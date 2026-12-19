// SmartNFC Core · P3b — estación de programación y control de calidad NFC (servidor).
//
// El navegador del operador solo informa lecturas crudas de cámara y Web NFC. Este módulo valida sesión, operador,
// intento, secuencia e idempotencia; resuelve la unidad desde el QR; calcula la URL autorizada desde la identidad
// registrada; clasifica, decide y registra. La base vuelve a exigir los invariantes por trigger
// (migración 20261216090100_core_qc_station). Documentación: docs/CORE_P3B_PROGRAMMING_STATION.md.
//
// Reglas clave:
//  - Ninguna escritura sin autorización previa registrada: la autorización reserva el UID y pasa la unidad a
//    PROGRAMMING (bloquea el SKU por el trigger de P1) ANTES de que el teléfono escriba.
//  - Incertidumbre después de autorizar una escritura (sin confirmación, error, cancelación, vencimiento) → QC_REVIEW.
//    Nunca se vuelve a REGISTERED.
//  - Bloqueos previos a la escritura (QR desconocido, otro lote, identidad cruzada, contenido ajeno) quedan registrados.
//  - Los intentos SIMULADOS nunca cambian una unidad ni reservan UID (también lo impide la base).
// Solo uso interno de Superadmin: las server actions verifican el rol antes de llamar aquí.
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type ProductUnitProductionStatus, type QcAttemptKind, type QcResult } from "@prisma/client";
import { prisma } from "../prisma";
import { ProductionError } from "./identity";
import { assertBatchNotRetired } from "./batch-retired";
import { assertNoPrivateCode } from "./private-text";
import { chileIso } from "./time";
import {
  ATTEMPT_MINUTES, MAX_PRE_READ_TRIES, SESSION_HOURS, WRITE_AUTH_SECONDS, LIMITS,
  classifyPreRead, computeMetrics, csvCell, decidePost, nfcUrlFor, parseQr, qrUrlFor, reasonText, sha256Hex, summarize,
  type PreClass, type RawReading,
} from "./station-rules";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const fail = (m: string): never => { throw new ProductionError(m); };

export type UnitView = { serial: number; skuCode: string | null; skuName: string | null; publicCode: string; expectedUrl: string; status: string };
export type StepResponse = {
  attemptId: string; seq: number; step: string; simulated: boolean;
  result: QcResult | null; reasons: string[]; messages: string[];
  unit: UnitView | null; unitStatus: string | null;
  preReadClass: PreClass | null; mayWrite: boolean; verifyOnly: boolean; writeUrl: string | null;
};

// ─── Recepción del lote ──────────────────────────────────────────────────────────────────────────────────
export async function recordReception(input: { batchId: string; receivedQuantity: number; notes: string | null; actorUserId: string }, db: Db = prisma) {
  if (!Number.isInteger(input.receivedQuantity) || input.receivedQuantity < 0 || input.receivedQuantity > 1_000_000) fail("Cantidad recibida inválida.");
  await assertNoPrivateCode(db, { Observaciones: input.notes });
  return db.$transaction(async tx => {
    const [b] = await tx.$queryRaw<{ id: string; ref: string; unitCount: number; status: string }[]>`
      SELECT "id", "ref", "unitCount", "status"::text FROM "ProductionBatch" WHERE "id" = ${input.batchId} FOR UPDATE`;
    if (!b) fail("Lote inexistente.");
    if (b.status === "RECEIVED" || b.status === "CLOSED") fail("El lote ya tiene una recepción completa.");
    await assertBatchNotRetired(b.id, tx);
    const r = await tx.productionBatchReception.create({ data: { batchId: b.id, expectedQuantity: b.unitCount, receivedQuantity: input.receivedQuantity, operatorUserId: input.actorUserId, notes: input.notes } });
    const complete = input.receivedQuantity === b.unitCount;
    if (complete) await tx.productionBatch.update({ where: { id: b.id }, data: { status: "RECEIVED" } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_BATCH_RECEPTION", entityType: "ProductionBatch", entityId: b.id,
      metadata: JSON.stringify({ ref: b.ref, expected: b.unitCount, received: input.receivedQuantity, complete, receptionId: r.id }) } });
    return { receptionId: r.id, complete, expected: b.unitCount, received: input.receivedQuantity };
  });
}

// ─── Sesiones ────────────────────────────────────────────────────────────────────────────────────────────
export async function openSession(input: { batchId: string; method: "WEB_NFC" | "SIMULATED"; deviceLabel: string; userAgent: string | null; actorUserId: string }, db: Db = prisma) {
  if (input.method === "SIMULATED" && !simulationAllowed()) fail(SIM_FORBIDDEN);
  const b = await db.productionBatch.findUnique({ where: { id: input.batchId }, select: { id: true, ref: true, status: true } });
  if (!b) fail("Lote inexistente.");
  if (b!.status !== "RECEIVED") fail("La estación se habilita después de registrar la recepción completa del lote.");
  await assertBatchNotRetired(b!.id, db);
  await assertNoPrivateCode(db, { Dispositivo: input.deviceLabel });
  const now = new Date();
  return db.$transaction(async tx => {
    const s = await tx.productionStationSession.create({ data: { batchId: b!.id, operatorUserId: input.actorUserId, method: input.method,
      deviceLabel: input.deviceLabel, userAgent: input.userAgent, startedAt: now, expiresAt: new Date(now.getTime() + SESSION_HOURS * 3_600_000) } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_STATION_SESSION_OPEN", entityType: "ProductionStationSession", entityId: s.id,
      metadata: JSON.stringify({ batch: b!.ref, method: input.method, device: input.deviceLabel }) } });
    return { sessionId: s.id, method: s.method, expiresAt: s.expiresAt.toISOString() };
  });
}

/** La simulación existe solo fuera de producción. Se decide en el servidor (la interfaz solo oculta el botón). */
export const simulationAllowed = () => process.env.VERCEL_ENV !== "production";
const SIM_FORBIDDEN = "La simulación no está disponible en producción.";

async function loadSession(db: Db | Tx, sessionId: string, actorUserId: string) {
  const s = await db.productionStationSession.findUnique({ where: { id: sessionId } });
  if (!s || s.operatorUserId !== actorUserId) fail("Sesión de producción inexistente o de otro operador.");
  if (s!.closedAt) fail("La sesión de producción está cerrada. Inicia una nueva.");
  if (s!.expiresAt <= new Date()) fail("La sesión de producción venció. Inicia una nueva.");
  // Defensa adicional: aunque existiera una sesión simulada (p. ej., creada antes de un cambio de entorno), no opera en producción.
  if (s!.method === "SIMULATED" && !simulationAllowed()) fail(SIM_FORBIDDEN);
  return s!;
}

export async function closeSession(sessionId: string, actorUserId: string, db: Db = prisma) {
  const s = await db.productionStationSession.findUnique({ where: { id: sessionId } });
  if (!s || s.operatorUserId !== actorUserId) fail("Sesión de producción inexistente o de otro operador.");
  await expireStale(db, { sessionId, force: true });
  if (s!.closedAt) return { closed: true };
  await db.$transaction(async tx => {
    await tx.productionStationSession.update({ where: { id: sessionId }, data: { closedAt: new Date() } });
    await tx.adminAuditLog.create({ data: { actorUserId, action: "PRODUCTION_STATION_SESSION_CLOSE", entityType: "ProductionStationSession", entityId: sessionId } });
  });
  return { closed: true };
}

// ─── Utilidades de intento ───────────────────────────────────────────────────────────────────────────────
type AttemptRow = Prisma.ProductQcAttemptGetPayload<object>;

async function addEvent(tx: Tx, attemptId: string, e: Omit<Prisma.ProductQcEventUncheckedCreateInput, "attemptId" | "seq">) {
  const last = await tx.productQcEvent.aggregate({ where: { attemptId }, _max: { seq: true } });
  await tx.productQcEvent.create({ data: { ...e, attemptId, seq: (last._max.seq ?? 0) + 1 } });
}

async function setUnitStatus(tx: Tx, a: AttemptRow, target: ProductUnitProductionStatus, chipUid?: string | null) {
  if (a.simulated || !a.unitId) return null;
  const u = await tx.productUnit.findUnique({ where: { id: a.unitId }, select: { productionStatus: true, chipUid: true } });
  if (!u) return null;
  if (u.productionStatus === target) return target;
  const data: Prisma.ProductUnitUncheckedUpdateInput = { productionStatus: target, qcAttemptId: a.id };
  if (chipUid && !u.chipUid) data.chipUid = chipUid;
  await tx.productUnit.update({ where: { id: a.unitId }, data });
  return target;
}

async function unitView(tx: Tx | Db, a: AttemptRow): Promise<UnitView | null> {
  if (!a.unitId) return null;
  const u = await tx.productUnit.findUnique({ where: { id: a.unitId }, select: { productionStatus: true, sku: { select: { name: true } }, petTag: { select: { publicCode: true } } } });
  return u && { serial: a.serial!, skuCode: a.skuCode, skuName: u.sku?.name ?? null, publicCode: u.petTag?.publicCode ?? "", expectedUrl: a.expectedUrl!, status: u.productionStatus };
}

function respond(a: AttemptRow, view: UnitView | null, extra: Partial<StepResponse> = {}): StepResponse {
  const reasons = (extra.reasons ?? a.reasons) as string[];
  return {
    attemptId: a.id, seq: a.seq, step: a.step, simulated: a.simulated, result: a.result, reasons, messages: reasons.map(reasonText),
    unit: view, unitStatus: view?.status ?? null, preReadClass: (a.preReadClass as PreClass | null) ?? null,
    mayWrite: false, verifyOnly: false, writeUrl: null, ...extra,
  };
}

/** Cierra el intento (evento CLOSE + cabecera) y aplica, si corresponde, el estado de la unidad. */
async function closeAttempt(tx: Tx, a: AttemptRow, result: QcResult, reasons: string[], unitTarget: ProductUnitProductionStatus | null, meta: { req?: ReqMeta; chipUid?: string | null } = {}) {
  await addEvent(tx, a.id, { type: "CLOSE", ok: result === "APPROVED", classification: result, detail: reasons.join(",").slice(0, 160) || null });
  const closed = await tx.productQcAttempt.update({ where: { id: a.id }, data: { step: "CLOSED", closedAt: new Date(), result, reasons, seq: a.seq + 1,
    ...(meta.req ? { lastRequestId: meta.req.requestId, lastRequestSha256: meta.req.fp } : {}) } });
  if (unitTarget) await setUnitStatus(tx, closed, unitTarget, meta.chipUid);
  const view = await unitView(tx, closed);
  const res = respond(closed, view);
  await tx.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = ${JSON.stringify(res)}::jsonb WHERE "id" = ${a.id}`;
  return { closed, res };
}

/** Una escritura ya autorizada deja el chip en estado físico incierto. */
const writeAuthorized = (a: AttemptRow) => a.writeAuthorizedAt !== null;

/**
 * Cierra como INTERRUMPIDO los intentos abiertos vencidos (o todos los de una sesión con force). Si la escritura estaba
 * autorizada, la unidad pasa a QC_REVIEW: el servidor no controla el chip y no puede saber si se modificó.
 */
export async function expireStale(db: Db, scope: { attemptId?: string; sessionId?: string; unitId?: string; batchId?: string; force?: boolean }) {
  const now = new Date();
  const where: Prisma.ProductQcAttemptWhereInput = { closedAt: null,
    ...(scope.attemptId ? { id: scope.attemptId } : {}), ...(scope.sessionId ? { sessionId: scope.sessionId } : {}),
    ...(scope.unitId ? { unitId: scope.unitId } : {}), ...(scope.batchId ? { batchId: scope.batchId } : {}),
    ...(scope.force ? {} : { OR: [{ expiresAt: { lte: now } }, { step: "WRITE_AUTHORIZED", writeAuthExpiresAt: { lte: now } },
      { session: { closedAt: { not: null } } }, { session: { expiresAt: { lte: now } } }] }) };
  const stale = await db.productQcAttempt.findMany({ where, select: { id: true } });
  for (const { id } of stale) {
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductQcAttempt" WHERE "id" = ${id} FOR UPDATE`;
      const a = await tx.productQcAttempt.findUnique({ where: { id } });
      if (!a || a.closedAt) return;
      if (a.unitId && !a.simulated) await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${a.unitId} FOR UPDATE`;
      if (writeAuthorized(a)) await closeAttempt(tx, a, "INTERRUPTED", ["INTERRUPTED_AFTER_WRITE_AUTH"], "QC_REVIEW");
      else await closeAttempt(tx, a, "INTERRUPTED", ["INTERRUPTED"], null);
    });
  }
  return stale.length;
}

type StepCtx = { sessionId: string; attemptId: string; requestId: string; seq: number; actorUserId: string };
/** Clave + huella de la solicitud en curso (la fija runStep/scanQr) para el cierre del intento. */
type ReqMeta = { requestId: string; fp: string };
/** Huella de idempotencia: operación, secuencia esperada y parámetros normalizados. */
const fingerprint = (op: string, seq: number, payload: unknown) => sha256Hex(JSON.stringify([op, seq, payload ?? null]));
const REUSED_KEY = "Clave de idempotencia reutilizada con parámetros distintos: la operación no se repite.";

/** Ejecuta un paso con bloqueo del intento, validación de sesión/operador/secuencia e idempotencia por requestId. */
async function runStep(db: Db, ctx: StepCtx, op: string, payload: unknown, fn: (tx: Tx, a: AttemptRow, req: ReqMeta) => Promise<StepResponse>): Promise<StepResponse> {
  const req: ReqMeta = { requestId: ctx.requestId, fp: fingerprint(op, ctx.seq, payload) };
  await expireStale(db, { attemptId: ctx.attemptId });
  const out = await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "ProductQcAttempt" WHERE "id" = ${ctx.attemptId} FOR UPDATE`;
    const a = await tx.productQcAttempt.findUnique({ where: { id: ctx.attemptId } });
    if (!a || a.sessionId !== ctx.sessionId || a.operatorUserId !== ctx.actorUserId) fail("Intento inexistente, de otra sesión o de otro operador.");
    if (a!.lastRequestId === ctx.requestId) {
      if (a!.lastRequestSha256 !== req.fp) fail(REUSED_KEY);
      if (a!.lastResponse) return a!.lastResponse as unknown as StepResponse;
    }
    if (a!.closedAt) fail(a!.result === "INTERRUPTED" ? "El intento venció y fue cerrado. Revisa la unidad y vuelve a escanear." : "El intento ya está cerrado.");
    await loadSession(tx, ctx.sessionId, ctx.actorUserId);
    if (a!.seq !== ctx.seq) fail("Acción antigua o repetida: el intento avanzó. Actualiza la pantalla.");
    if (a!.unitId && !a!.simulated) await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${a!.unitId} FOR UPDATE`;
    const res = await fn(tx, a!, req);
    await tx.$executeRaw`UPDATE "ProductQcAttempt" SET "lastResponse" = ${JSON.stringify(res)}::jsonb, "lastRequestId" = ${req.requestId}, "lastRequestSha256" = ${req.fp} WHERE "id" = ${a!.id} AND "closedAt" IS NULL`;
    return res;
  });
  return out;
}

async function advance(tx: Tx, a: AttemptRow, data: Prisma.ProductQcAttemptUncheckedUpdateInput) {
  return tx.productQcAttempt.update({ where: { id: a.id }, data: { ...data, seq: a.seq + 1 } });
}

// ─── Paso 1: QR ──────────────────────────────────────────────────────────────────────────────────────────
export async function scanQr(input: { sessionId: string; qrText: string; requestId: string; actorUserId: string }, db: Db = prisma): Promise<StepResponse> {
  const session = await loadSession(db, input.sessionId, input.actorUserId);
  await expireStale(db, { sessionId: session.id });
  const req: ReqMeta = { requestId: input.requestId, fp: fingerprint("scanQr", 0, String(input.qrText).slice(0, LIMITS.qrText)) };
  const replay = await db.productQcAttempt.findFirst({ where: { sessionId: session.id, lastRequestId: input.requestId } });
  if (replay && replay.lastRequestSha256 !== req.fp) fail(REUSED_KEY);
  if (replay?.lastResponse) return replay.lastResponse as unknown as StepResponse;
  const batch = await db.productionBatch.findUnique({ where: { id: session.batchId }, select: { id: true, manifestOrigin: true } });
  const qr = parseQr(input.qrText);
  const qrSha256 = sha256Hex(String(input.qrText).slice(0, LIMITS.qrText));
  const simulated = session.method === "SIMULATED";
  const now = new Date(); const expiresAt = new Date(now.getTime() + ATTEMPT_MINUTES * 60_000);

  // Resolución de la unidad (solo lectura).
  let reason: string | null = null; let qrClass = "UNIT"; let unitId: string | null = null;
  if (qr.kind === "INVALID") { reason = "QR_INVALID"; qrClass = "INVALID"; }
  else if (qr.kind === "PET_NFC") { reason = "QR_IS_NFC_URL"; qrClass = "NFC_URL"; }
  else if (qr.origin !== batch!.manifestOrigin) { reason = "QR_UNKNOWN"; qrClass = "UNKNOWN"; }
  else {
    const tag = await db.petTag.findUnique({ where: { publicCode: qr.code }, select: { productUnit: { select: { id: true, batchId: true } } } });
    if (!tag?.productUnit) { reason = "QR_UNKNOWN"; qrClass = "UNKNOWN"; }
    else if (tag.productUnit.batchId !== session.batchId) { reason = "QR_OTHER_BATCH"; qrClass = "OTHER_BATCH"; }
    else unitId = tag.productUnit.id;
  }
  const code = qr.kind === "INVALID" ? null : qr.code;

  if (!unitId) {
    // QR desconocido u otro lote: bloqueo preventivo registrado, sin tocar ninguna unidad.
    return db.$transaction(async tx => {
      const a = await tx.productQcAttempt.create({ data: { sessionId: session.id, batchId: session.batchId, operatorUserId: input.actorUserId, simulated,
        qrClass, qrCode: code, qrSha256, startedAt: now, expiresAt, seq: 1, lastRequestId: input.requestId, lastRequestSha256: req.fp } });
      await addEvent(tx, a.id, { type: "QR", ok: false, readCode: code, classification: qrClass, detail: reason });
      return (await closeAttempt(tx, a, "BLOCKED_PRE_WRITE", [reason!], null, { req })).res;
    });
  }

  await expireStale(db, { unitId });
  try {
    return await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${unitId} FOR UPDATE`;
      const u = await tx.productUnit.findUnique({ where: { id: unitId! }, select: { id: true, serial: true, productionStatus: true, skuId: true,
        sku: { select: { sku: true, active: true } }, petTag: { select: { publicCode: true, status: true } } } });
      const last = await tx.productQcAttempt.aggregate({ where: { unitId: unitId! }, _max: { attemptNo: true } });
      const base = { sessionId: session.id, batchId: session.batchId, unitId: unitId!, operatorUserId: input.actorUserId, simulated,
        attemptNo: (last._max.attemptNo ?? 0) + 1, qrClass, qrCode: code, qrSha256, skuId: u!.skuId, skuCode: u!.sku?.sku ?? null, serial: u!.serial,
        expectedUrl: nfcUrlFor(batch!.manifestOrigin, u!.petTag!.publicCode), startedAt: now, expiresAt, seq: 1, lastRequestId: input.requestId, lastRequestSha256: req.fp };
      if (qrUrlFor(batch!.manifestOrigin, u!.petTag!.publicCode) !== String(input.qrText).trim()) fail("QR inconsistente.");

      let block: string | null = null;
      if (u!.petTag!.status !== "UNASSIGNED") block = "SOURCE_NOT_ELIGIBLE";
      else if (!u!.skuId) block = "NO_SKU";
      else if (!u!.sku!.active) block = "SKU_DISABLED";
      else if (!simulated && await tx.productQcAttempt.count({ where: { unitId: unitId!, closedAt: null, simulated: false } })) block = "UNIT_BUSY";

      let kind: QcAttemptKind = "STANDARD"; let grantId: string | null = null;
      if (!block && u!.productionStatus !== "REGISTERED") {
        const g = await tx.productQcReprocessGrant.findFirst({ where: { unitId: unitId!, expiresAt: { gt: now }, attempt: null }, orderBy: { createdAt: "desc" } });
        // Unidad ya aprobada y sin autorización: aviso informativo (no es un riesgo), pero el intento queda registrado igual.
        // Una unidad CONCILIADA (P3c) también está terminada; reprocesar su chip exige antes anular su conciliación.
        if (u!.productionStatus === "RECONCILED" || (!g && u!.productionStatus === "QC_APPROVED")) block = "ALREADY_APPROVED";
        else if (!g || !["QC_APPROVED", "QC_REVIEW", "QC_REJECTED"].includes(u!.productionStatus)) block = "NEEDS_REPROCESS_GRANT";
        else if (!simulated) { kind = g.kind; grantId = g.id; }
        else block = "NEEDS_REPROCESS_GRANT"; // la simulación no consume autorizaciones reales
      }
      const a = await tx.productQcAttempt.create({ data: { ...base, kind, grantId } });
      await addEvent(tx, a.id, { type: "QR", ok: !block, readCode: code, classification: "UNIT", detail: block });
      if (block) return (await closeAttempt(tx, a, "BLOCKED_PRE_WRITE", [block], null, { req })).res;
      // Reproceso: una aprobación (o rechazo) histórica deja de estar vigente desde ahora.
      if (kind !== "STANDARD") await setUnitStatus(tx, a, "QC_REVIEW");
      const res = respond(a, await unitView(tx, a));
      await tx.productQcAttempt.update({ where: { id: a.id }, data: { lastResponse: res as unknown as Prisma.InputJsonValue } });
      return res;
    });
  } catch (e) {
    if (isUnique(e)) fail("La unidad está en proceso en otro dispositivo.");
    throw e;
  }
}

// ─── Paso 2: lectura previa ──────────────────────────────────────────────────────────────────────────────
export async function submitPreRead(ctx: StepCtx & { reading: RawReading }, db: Db = prisma) {
  return runStep(db, ctx, "preRead", ctx.reading, async (tx, a, req) => {
    if (a.step !== "IDENTIFIED") fail("Paso no válido: la lectura previa ya se registró.");
    const r = ctx.reading;
    if (!r.ok) {
      const tries = a.preReadTries + 1;
      await addEvent(tx, a.id, { type: "PRE_READ", ok: false, classification: "ERROR", detail: r.errorName });
      const upd = await advance(tx, a, { preReadTries: tries });
      if (r.errorName === "AbortError") return (await closeAttempt(tx, upd, "CANCELLED", ["CANCELLED"], null, { req })).res;
      if (tries >= MAX_PRE_READ_TRIES) return (await closeAttempt(tx, upd, "BLOCKED_PRE_WRITE", ["PRE_READ_FAILED", `PRE_READ_ERROR:${r.errorName}`], null, { req })).res;
      return respond(upd, await unitView(tx, upd), { reasons: [`PRE_READ_ERROR:${r.errorName}`] });
    }
    const sum = summarize(r);
    const cls = classifyPreRead(r, a.expectedUrl!);
    let block: string | null = null;
    if (!sum.uid) block = "UID_MISSING";
    else {
      const other = await tx.productUnit.findFirst({ where: { chipUid: sum.uid, NOT: { id: a.unitId! } }, select: { id: true } });
      const own = await tx.productUnit.findUnique({ where: { id: a.unitId! }, select: { chipUid: true } });
      if (other) block = "CHIP_OF_OTHER_UNIT";
      else if (own?.chipUid && own.chipUid !== sum.uid) block = "CHIP_MISMATCH";
      else if (cls === "OTHER_IDENTITY") block = "OTHER_IDENTITY";
      else if (cls === "FOREIGN") block = "FOREIGN_CONTENT";
      else if (cls === "BLANK" && a.kind === "REPROCESS_VERIFY") block = "VERIFY_CHIP_BLANK";
    }
    await addEvent(tx, a.id, { type: "PRE_READ", ok: !block, uid: sum.uid || null, recordCount: sum.recordCount, recordType: sum.recordType,
      contentSha256: sum.contentSha256, readCode: sum.readCode, classification: cls, detail: block });
    const upd = await advance(tx, a, { preReadTries: a.preReadTries + 1, preReadClass: cls, preUid: sum.uid || null, ...(block ? {} : { step: "PRE_READ" }) });
    if (block) {
      const result: QcResult = block === "UID_MISSING" || block === "VERIFY_CHIP_BLANK" ? "REVIEW" : "BLOCKED_PRE_WRITE";
      return (await closeAttempt(tx, upd, result, [block], "QC_REVIEW", { req })).res;
    }
    return respond(upd, await unitView(tx, upd), { mayWrite: cls === "BLANK" && a.kind !== "REPROCESS_VERIFY", verifyOnly: cls === "EXPECTED" });
  });
}

// ─── Paso 3: autorización de escritura (antes de tocar el chip) ──────────────────────────────────────────
export async function authorizeWrite(ctx: StepCtx, db: Db = prisma): Promise<StepResponse> {
  try {
    return await runStep(db, ctx, "authorizeWrite", null, async (tx, a) => {
      if (a.step !== "PRE_READ" || a.preReadClass !== "BLANK" || a.kind === "REPROCESS_VERIFY") fail("Escritura no autorizada para este intento.");
      const now = new Date();
      const upd = await advance(tx, a, { step: "WRITE_AUTHORIZED", writeAuthorizedAt: now, writeAuthExpiresAt: new Date(now.getTime() + WRITE_AUTH_SECONDS * 1000) });
      await addEvent(tx, a.id, { type: "WRITE_AUTHORIZED", ok: true, uid: a.preUid, detail: `expira en ${WRITE_AUTH_SECONDS}s` });
      // Reserva del UID y paso a PROGRAMMING (bloquea el SKU) en la MISMA transacción, antes de escribir.
      await setUnitStatus(tx, upd, "PROGRAMMING", a.preUid);
      return respond(upd, await unitView(tx, upd), { writeUrl: a.expectedUrl });
    });
  } catch (e) {
    if (!isUnique(e)) throw e;
    // Carrera: otro intento reservó el mismo UID primero. Este intento queda bloqueado y la unidad en revisión.
    const req: ReqMeta = { requestId: ctx.requestId, fp: fingerprint("authorizeWrite", ctx.seq, null) };
    return db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductQcAttempt" WHERE "id" = ${ctx.attemptId} FOR UPDATE`;
      const a = await tx.productQcAttempt.findUnique({ where: { id: ctx.attemptId } });
      if (!a || a.closedAt) fail("El intento ya está cerrado.");
      return (await closeAttempt(tx, a!, "BLOCKED_PRE_WRITE", ["UID_RESERVED_ELSEWHERE"], "QC_REVIEW", { req })).res;
    });
  }
}

// ─── Paso 4: resultado de la escritura informado por el teléfono ─────────────────────────────────────────
export async function reportWrite(ctx: StepCtx & { ok: boolean; errorName: string }, db: Db = prisma) {
  return runStep(db, ctx, "reportWrite", { ok: ctx.ok, errorName: ctx.ok ? "" : ctx.errorName }, async (tx, a, req) => {
    if (a.step !== "WRITE_AUTHORIZED") fail("Paso no válido: no hay una escritura autorizada pendiente.");
    if (!a.writeAuthExpiresAt || a.writeAuthExpiresAt <= new Date()) {
      await addEvent(tx, a.id, { type: "WRITE_RESULT", ok: false, classification: "LATE", detail: ctx.ok ? "informó éxito tarde" : ctx.errorName });
      return (await closeAttempt(tx, await advance(tx, a, {}), "REVIEW", ["WRITE_REPORT_LATE"], "QC_REVIEW", { req })).res;
    }
    await addEvent(tx, a.id, { type: "WRITE_RESULT", ok: ctx.ok, uid: a.preUid, classification: ctx.ok ? "OK" : "ERROR", detail: ctx.ok ? null : ctx.errorName });
    if (!ctx.ok) {
      const why = ctx.errorName === "AbortError" ? "CANCELLED_AFTER_WRITE_AUTH" : "WRITE_FAILED";
      return (await closeAttempt(tx, await advance(tx, a, {}), "REVIEW", [why], "QC_REVIEW", { req })).res;
    }
    const upd = await advance(tx, a, { step: "WRITTEN" });
    await setUnitStatus(tx, upd, "PROGRAMMED");
    return respond(upd, await unitView(tx, upd));
  });
}

// ─── Paso 5: retiro físico confirmado por el operador ────────────────────────────────────────────────────
export async function confirmRemoval(ctx: StepCtx, db: Db = prisma) {
  return runStep(db, ctx, "confirmRemoval", null, async (tx, a) => {
    const verifyPath = a.step === "PRE_READ" && a.preReadClass === "EXPECTED";
    if (a.step !== "WRITTEN" && !verifyPath) fail("Paso no válido: primero lee (y, si corresponde, escribe) el chip.");
    await addEvent(tx, a.id, { type: "REMOVAL", ok: true });
    const upd = await advance(tx, a, { step: "REMOVED" });
    return respond(upd, await unitView(tx, upd));
  });
}

// ─── Paso 6: lectura posterior independiente y decisión ──────────────────────────────────────────────────
export async function submitPostRead(ctx: StepCtx & { reading: RawReading }, db: Db = prisma): Promise<StepResponse> {
  try {
    return await runStep(db, ctx, "postRead", ctx.reading, async (tx, a, req) => {
      if (a.step !== "REMOVED") fail("Paso no válido: confirma el retiro del chip antes de verificar.");
      const r = ctx.reading;
      const d = decidePost(r, a.expectedUrl!, a.preUid);
      const sum = r.ok ? summarize(r) : null;
      await addEvent(tx, a.id, { type: "POST_READ", ok: d.result === "APPROVED", uid: sum?.uid || null, recordCount: sum?.recordCount ?? null,
        recordType: sum?.recordType ?? null, contentSha256: sum?.contentSha256 ?? null, readCode: sum?.readCode ?? null,
        classification: d.result, detail: r.ok ? d.reasons.join(",").slice(0, 160) || null : r.errorName });
      const upd = await advance(tx, a, {});
      const target: ProductUnitProductionStatus = d.result === "APPROVED" ? "QC_APPROVED" : d.result === "REJECTED" ? "QC_REJECTED" : "QC_REVIEW";
      return (await closeAttempt(tx, upd, d.result, d.reasons, target, { req, chipUid: a.preUid })).res;
    });
  } catch (e) {
    if (!isUnique(e)) throw e;
    const req: ReqMeta = { requestId: ctx.requestId, fp: fingerprint("postRead", ctx.seq, ctx.reading) };
    return db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductQcAttempt" WHERE "id" = ${ctx.attemptId} FOR UPDATE`;
      const a = await tx.productQcAttempt.findUnique({ where: { id: ctx.attemptId } });
      if (!a || a.closedAt) fail("El intento ya está cerrado.");
      return (await closeAttempt(tx, a!, "REVIEW", ["UID_RESERVED_ELSEWHERE"], "QC_REVIEW", { req })).res;
    });
  }
}

// ─── Cancelación y reanudación ───────────────────────────────────────────────────────────────────────────
export async function cancelAttempt(ctx: StepCtx, db: Db = prisma) {
  return runStep(db, ctx, "cancel", null, async (tx, a, req) => {
    const upd = await advance(tx, a, {});
    if (writeAuthorized(a)) return (await closeAttempt(tx, upd, "REVIEW", ["CANCELLED_AFTER_WRITE_AUTH"], "QC_REVIEW", { req })).res;
    return (await closeAttempt(tx, upd, "CANCELLED", ["CANCELLED"], null, { req })).res;
  });
}

/**
 * Estado de la sesión al (re)abrir la página. Si había una escritura autorizada sin resultado, NO se reanuda: el chip pudo
 * haberse modificado; el intento se cierra como INTERRUMPIDO y la unidad pasa a QC_REVIEW.
 */
export async function sessionState(sessionId: string, actorUserId: string, db: Db = prisma) {
  const s = await db.productionStationSession.findUnique({ where: { id: sessionId } });
  if (!s || s.operatorUserId !== actorUserId) return { valid: false as const, reason: "Sesión inexistente o de otro operador." };
  if (s.method === "SIMULATED" && !simulationAllowed()) return { valid: false as const, reason: SIM_FORBIDDEN };
  await expireStale(db, { sessionId });
  if (s.closedAt || s.expiresAt <= new Date()) {
    await expireStale(db, { sessionId, force: true });
    return { valid: false as const, reason: s.closedAt ? "La sesión está cerrada." : "La sesión venció." };
  }
  const open = await db.productQcAttempt.findFirst({ where: { sessionId, closedAt: null } });
  let resumed: StepResponse | null = null; let interrupted: StepResponse | null = null;
  if (open?.step === "WRITE_AUTHORIZED") {
    interrupted = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductQcAttempt" WHERE "id" = ${open.id} FOR UPDATE`;
      const a = await tx.productQcAttempt.findUnique({ where: { id: open.id } });
      if (!a || a.closedAt) return null;
      if (a.unitId && !a.simulated) await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${a.unitId} FOR UPDATE`;
      return (await closeAttempt(tx, a, "INTERRUPTED", ["INTERRUPTED_AFTER_WRITE_AUTH"], "QC_REVIEW")).res;
    });
  } else if (open) {
    resumed = (open.lastResponse as unknown as StepResponse) ?? respond(open, await unitView(db, open));
  }
  return { valid: true as const, sessionId, batchId: s.batchId, method: s.method, deviceLabel: s.deviceLabel, expiresAt: s.expiresAt.toISOString(), resumed, interrupted };
}

// ─── Reproceso ───────────────────────────────────────────────────────────────────────────────────────────
export async function grantReprocess(input: { batchId: string; serial: number; kind: "REPROCESS_VERIFY" | "REPROCESS_REWRITE"; reason: string; actorUserId: string; hours?: number }, db: Db = prisma) {
  if (input.reason.trim().length < 10) fail("El motivo del reproceso es obligatorio (mínimo 10 caracteres).");
  await assertNoPrivateCode(db, { Motivo: input.reason });
  if (!Number.isInteger(input.serial) || input.serial < 1) fail("Número de fabricación inválido.");
  const hours = Math.min(Math.max(input.hours ?? 4, 1), 24);
  const target = await db.productUnit.findUnique({ where: { batchId_serial: { batchId: input.batchId, serial: input.serial } }, select: { id: true } });
  if (!target) fail("No existe esa unidad en el lote.");
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${target!.id} FOR UPDATE`;
    const u = await tx.productUnit.findUnique({ where: { id: target!.id }, select: { id: true, serial: true, productionStatus: true, batch: { select: { ref: true } } } });
    if (!u) fail("Unidad inexistente.");
    if (!["QC_APPROVED", "QC_REVIEW", "QC_REJECTED"].includes(u!.productionStatus)) fail("Solo se autoriza reproceso de unidades aprobadas, en revisión o rechazadas.");
    const now = new Date();
    const g = await tx.productQcReprocessGrant.create({ data: { unitId: u!.id, kind: input.kind, reason: input.reason.trim(), grantedByUserId: input.actorUserId,
      createdAt: now, expiresAt: new Date(now.getTime() + hours * 3_600_000) } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_QC_REPROCESS_GRANT", entityType: "ProductUnit", entityId: u!.id,
      metadata: JSON.stringify({ batch: u!.batch.ref, serial: u!.serial, kind: input.kind, status: u!.productionStatus, grantId: g.id, expiresAt: g.expiresAt }) } });
    return { grantId: g.id, expiresAt: g.expiresAt.toISOString() };
  });
}

// ─── Consulta, indicadores e historial ───────────────────────────────────────────────────────────────────
export async function getStationOverview(batchId: string, db: Db = prisma) {
  const batch = await db.productionBatch.findUnique({ where: { id: batchId }, select: { id: true, ref: true, label: true, status: true, unitCount: true, line: true,
    petTagBatch: { select: { kind: true } } } });
  if (!batch) return null;
  await expireStale(db, { batchId });
  const [receptions, statusRows, openAttempts, attempts, grants] = await Promise.all([
    db.productionBatchReception.findMany({ where: { batchId }, orderBy: { receivedAt: "asc" } }),
    db.productUnit.groupBy({ by: ["productionStatus"], where: { batchId }, _count: { _all: true } }),
    db.productQcAttempt.count({ where: { batchId, closedAt: null, simulated: false } }),
    db.productQcAttempt.findMany({ where: { batchId }, orderBy: { startedAt: "desc" },
      select: { id: true, serial: true, skuCode: true, kind: true, result: true, reasons: true, simulated: true, startedAt: true, closedAt: true, sessionId: true, qrClass: true, qrCode: true,
        events: { where: { type: "POST_READ" }, select: { id: true } } } }),
    db.productQcReprocessGrant.findMany({ where: { unit: { batchId } }, orderBy: { createdAt: "desc" }, take: 20,
      select: { id: true, kind: true, reason: true, createdAt: true, expiresAt: true, unit: { select: { serial: true } }, attempt: { select: { id: true } } } }),
  ]);
  const counts: Record<string, number> = { REGISTERED: 0, PROGRAMMING: 0, PROGRAMMED: 0, QC_APPROVED: 0, QC_REVIEW: 0, QC_REJECTED: 0, RECONCILED: 0 };
  for (const r of statusRows) counts[r.productionStatus] = r._count._all;
  const metrics = computeMetrics(attempts.map(a => ({ result: a.result, kind: a.kind, startedAt: a.startedAt, closedAt: a.closedAt, simulated: a.simulated,
    skuCode: a.skuCode, sessionId: a.sessionId, reachedPostRead: a.events.length > 0, reasons: a.reasons })));
  return {
    batch: { id: batch.id, ref: batch.ref, label: batch.label, status: batch.status, unitCount: batch.unitCount, sourceKind: batch.petTagBatch?.kind ?? null },
    receptions: receptions.map(r => ({ id: r.id, expected: r.expectedQuantity, received: r.receivedQuantity, notes: r.notes, at: r.receivedAt.toISOString() })),
    counts, inProcess: openAttempts, metrics,
    recent: attempts.slice(0, 40).map(a => ({ id: a.id, serial: a.serial, sku: a.skuCode, kind: a.kind, result: a.result, reasons: a.reasons, messages: a.reasons.map(reasonText),
      simulated: a.simulated, startedAt: a.startedAt.toISOString(), closedAt: a.closedAt?.toISOString() ?? null, qrClass: a.qrClass })),
    grants: grants.map(g => ({ id: g.id, serial: g.unit.serial, kind: g.kind, reason: g.reason, createdAt: g.createdAt.toISOString(), expiresAt: g.expiresAt.toISOString(), used: !!g.attempt })),
  };
}

export const QC_CSV_COLUMNS = ["intento", "entorno", "inicio_utc", "cierre_utc", "duracion_s", "sesion", "dispositivo", "operador", "lote", "numero", "sku", "tipo",
  "qr_clase", "qr_codigo", "lectura_previa", "uid_previo", "resultado", "motivos", "eventos", "inicio_chile", "cierre_chile"];

/** Historial completo del lote, incluidos los bloqueos previos a la escritura. Sin contenido de chips ajenos. */
export async function exportQcHistoryCsv(batchId: string, db: Db = prisma) {
  const batch = await db.productionBatch.findUnique({ where: { id: batchId }, select: { ref: true } });
  if (!batch) fail("Lote inexistente.");
  const rows = await db.productQcAttempt.findMany({ where: { batchId }, orderBy: { startedAt: "asc" },
    include: { session: { select: { deviceLabel: true, method: true } }, events: { orderBy: { seq: "asc" } } } });
  const lines = rows.map(a => [a.id, a.simulated ? "SIMULACIÓN" : "HARDWARE REAL", a.startedAt.toISOString(), a.closedAt?.toISOString() ?? "",
    a.closedAt ? ((a.closedAt.getTime() - a.startedAt.getTime()) / 1000).toFixed(1) : "", a.sessionId, a.session.deviceLabel, a.operatorUserId, batch!.ref,
    a.serial ?? "", a.skuCode ?? "", a.kind, a.qrClass, a.qrCode ?? "", a.preReadClass ?? "", a.preUid ?? "", a.result ?? "ABIERTO", a.reasons.join(" "),
    a.events.map(e => `${e.seq}:${e.type}:${e.ok ? "ok" : "no"}${e.uid ? `:${e.uid}` : ""}${e.classification ? `:${e.classification}` : ""}`).join(" | "),
    chileIso(a.startedAt), a.closedAt ? chileIso(a.closedAt) : ""].map(csvCell).join(","));
  return { filename: `control-calidad-${batch!.ref}.csv`, csv: `﻿${[QC_CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n` };
}

export const newRequestId = () => randomUUID();
