// SmartNFC Core · P3c — conciliación de chapita (QR), chip NFC aprobado y tarjeta de activación (opción B).
//
// Flujo por unidad: 1) QR de la chapita → 2) lectura NFC (sin escribir): UID = chip aprobado en P3b y URL = la autorizada
// → 3) QR de conciliación de la tarjeta: debe ser la tarjeta VIGENTE de ESA unidad. Solo con las tres coincidencias en
// el mismo intento la unidad pasa a RECONCILED (la base lo vuelve a exigir por trigger).
//
// Reglas:
//  · Nunca se recibe ni se guarda el código privado; del código de conciliación solo se guarda su SHA-256.
//  · Una discrepancia (chip distinto, contenido distinto, tarjeta de otra unidad, anulada o desconocida) cierra el intento
//    como MISMATCH y RETIENE la unidad: volver a conciliarla exige una autorización de Superadmin (motivo, vencimiento,
//    un solo uso). Errores de manipulación (leer el QR equivocado, lectura fallida) permiten reintentar en el mismo intento.
//  · Idempotencia por requestId (misma clave + mismos parámetros → misma respuesta; otros parámetros → rechazo).
//  · La simulación solo existe fuera de producción y nunca cambia una unidad.
// Solo uso interno de Superadmin: las server actions verifican el rol antes de llamar aquí.
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient, type ReconcileResult } from "@prisma/client";
import { prisma } from "../prisma";
import { parseCardManifest, parseCardScan, reconcileSha256 } from "./activation-card";
import { assertCardKeyAccepted, labCardKeysAllowed } from "./card-key-registry";
import { ProductionError } from "./identity";
import { assertBatchNotRetired } from "./batch-retired";
import { assertNoPrivateCode } from "./private-text";
import { simulationAllowed } from "./station";
import { ATTEMPT_MINUTES, csvCell, LIMITS, nfcUrlFor, parseQr, sha256Hex, summarize, type RawReading } from "./station-rules";
import { chileIso } from "./time";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
type Attempt = Prisma.ProductReconcileAttemptGetPayload<object>;
const fail = (m: string): never => { throw new ProductionError(m); };
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const SIM_FORBIDDEN = "La simulación no está disponible en producción.";
const REUSED_KEY = "Clave de idempotencia reutilizada con parámetros distintos: la operación no se repite.";
export const MAX_RETRIES = 3;
const pad = (n: number) => String(n).padStart(4, "0");

// ─── Textos ──────────────────────────────────────────────────────────────────────────────────────────────
const TEXT: Record<string, string> = {
  QR_INVALID: "El QR no es una chapita SmartNFC Pet.",
  QR_IS_CARD: "Escaneaste primero la tarjeta. El orden es: 1) QR de la chapita, 2) chip, 3) QR de la tarjeta.",
  QR_IS_NFC_URL: "Se leyó la URL del chip, no el QR impreso de la chapita.",
  QR_UNKNOWN: "QR desconocido: no corresponde a ninguna unidad registrada.",
  QR_OTHER_BATCH: "El QR pertenece a otro lote.",
  ALREADY_RECONCILED: "Esta chapita ya está conciliada con su tarjeta. No hay que hacer nada más: déjala con las terminadas.",
  NOT_QC_APPROVED: "La chapita no está aprobada en el control de calidad: primero debe pasar por la estación de programación.",
  SOURCE_NOT_ELIGIBLE: "La chapita ya no está disponible (retirada, activada, pausada o repuesta): no se concilia ni se embala. Apártala y avisa al supervisor.",
  NO_ACTIVE_CARD: "La unidad no tiene una tarjeta de activación vigente registrada.",
  CARD_LOST_QUARANTINE: "CUARENTENA: la tarjeta de esta chapita se reportó EXTRAVIADA. No se concilia ni se embala; apártala y avisa al supervisor.",
  CARD_OBSOLETE: "Esa tarjeta es de un formato anterior y no es válida. Avisa al supervisor.",
  NEEDS_RECONCILE_GRANT: "La unidad quedó retenida por una discrepancia anterior: requiere autorización del supervisor.",
  UNIT_BUSY: "La unidad se está conciliando en otro dispositivo.",
  NFC_READ_FAILED: "No se pudo leer el chip.",
  NFC_READ_EMPTY: "El chip se detectó, pero su contenido no alcanzó a leerse. Mantén el chip QUIETO sobre el teléfono hasta que la pantalla cambie.",
  NFC_EMPTY_REPEATED: "Se agotaron las 3 lecturas permitidas y en la última el chip correcto apareció SIN contenido: pudo borrarse. Apártalo y avisa al supervisor.",
  NFC_CONTENT_OTHER_IDENTITY: "El chip contiene la URL de OTRA chapita SmartNFC.",
  UID_MISSING: "El chip no mostró su UID: no se puede confirmar que sea el chip aprobado.",
  CHIP_MISMATCH: "El chip NO es el que se aprobó para esta chapita.",
  CHIP_OF_OTHER_UNIT: "El chip pertenece a otra chapita",
  NFC_CONTENT_MISMATCH: "El contenido del chip no es la URL autorizada de esta chapita.",
  CARD_IS_UNIT_QR: "Escaneaste el QR de una chapita, no el de la tarjeta. Escanea el QR pequeño de la tarjeta.",
  CARD_LOOKS_PRIVATE: "Eso parece el código PRIVADO de la tarjeta: no se escanea ni se registra. Escanea el QR de control de embalaje.",
  CARD_INVALID: "El QR leído no es un QR de conciliación de tarjeta SmartNFC.",
  CARD_UNKNOWN: "Tarjeta desconocida: no está registrada para ningún lote.",
  CARD_REVOKED: "Esa tarjeta fue ANULADA (reemplazada): no debe embalarse.",
  CARD_OF_OTHER_UNIT: "La tarjeta corresponde a OTRA chapita",
  TOO_MANY_RETRIES: "Demasiados intentos fallidos de lectura: la operación se cerró sin cambios.",
  INTERRUPTED: "Operación interrumpida (venció o se cerró la sesión).",
  CANCELLED: "Operación cancelada.",
};
export function reconcileText(code: string) {
  const [k, v] = code.split(":");
  return v && (k === "CHIP_OF_OTHER_UNIT" || k === "CARD_OF_OTHER_UNIT") ? `${TEXT[k]} (N.º ${v}).` : TEXT[k] ?? code;
}

export type ReconcileUnitView = { serial: number; skuCode: string | null; publicCode: string; expectedUrl: string; status: string; cardSeq: number | null };
export type ReconcileResponse = {
  attemptId: string; seq: number; step: string; simulated: boolean; result: ReconcileResult | null; reasons: string[]; messages: string[];
  /** Avisos de un paso que se puede reintentar (no cierran el intento). */
  notices: string[]; unit: ReconcileUnitView | null;
  /** Solo en simulación: UID esperado, para el panel de ensayo. */
  simExpectedUid: string | null;
};

// ─── Importación de manifiestos de tarjetas (sin secretos) ───────────────────────────────────────────────
export { labCardKeysAllowed } from "./card-key-registry";

/**
 * Importa un manifiesto PÚBLICO de tarjetas (derivación v2). La reposición es solo por DAÑO: exige motivo y la constancia
 * de que la tarjeta dañada fue destruida (quién y testigo opcional). Una tarjeta EXTRAVIADA no se repone así: se reporta
 * con reportLostCard (cuarentena) y solo tras liberar la cuarentena (tarjeta recuperada y destruida) se importa la nueva.
 */
export async function importCardManifest(input: { batchId: string; manifestText: string; approvedSha256: string; actorUserId: string; reason?: string | null;
  destructionConfirmed?: boolean; destructionWitness?: string | null }, db: Db = prisma) {
  const parsed = await parseCardManifest(input.manifestText, { approvedSha256: input.approvedSha256 });
  if (!parsed.ok) throw new ProductionError(parsed.errors.slice(0, 5).join(" "));
  const m = parsed.value;
  // Clave LAB: solo si el entorno lo habilita (rechazo inmediato, sin abrir la transacción); la regla completa (clave de
  // producción autorizada, base sin claves de producción para LAB) se aplica dentro de la transacción.
  if (m.derivation.keyPurpose === "LAB" && !labCardKeysAllowed()) fail("El manifiesto se generó con una clave de LABORATORIO: no se acepta en este entorno.");
  const reason = input.reason?.trim() || null;
  const witness = input.destructionWitness?.trim().slice(0, 120) || null;
  if (m.kind === "REPLACEMENT" && (!reason || reason.length < 10)) fail("La reposición de una tarjeta exige un motivo (mínimo 10 caracteres).");
  await assertNoPrivateCode(db, { Motivo: reason, Testigo: witness });
  return db.$transaction(async tx => {
    const [b] = await tx.$queryRaw<{ id: string; ref: string; manifestSha256: string }[]>`
      SELECT "id", "ref", "manifestSha256" FROM "ProductionBatch" WHERE "id" = ${input.batchId} FOR UPDATE`;
    if (!b) fail("Lote inexistente.");
    await assertBatchNotRetired(b.id, tx);
    await assertCardKeyAccepted(tx, m.derivation);
    if (m.batch.ref !== b.ref) fail(`El manifiesto de tarjetas es del lote ${m.batch.ref}, no de ${b.ref}.`);
    if (m.productionManifestSha256 !== b.manifestSha256) fail("El manifiesto de tarjetas no se generó desde el manifiesto de producción aprobado de este lote.");
    const prev = await tx.productActivationCardImport.findUnique({ where: { manifestSha256: m.sha256 } });
    if (prev) {
      if (prev.batchId !== b.id) fail("Ese manifiesto ya se importó en otro lote.");
      return { importId: prev.id, created: 0, alreadyImported: true, kind: prev.kind, sha256: m.sha256 };
    }
    const units = await tx.productUnit.findMany({ where: { batchId: b.id, serial: { in: m.cards.map(c => c.serial) } },
      select: { id: true, serial: true, productionStatus: true, reconcileAttemptId: true, petTag: { select: { publicCode: true } },
        activationCards: { select: { id: true, cardSeq: true, status: true } } } });
    const bySerial = new Map(units.map(u => [u.serial, u]));
    for (const c of m.cards) {
      const u = bySerial.get(c.serial);
      if (!u || u.petTag?.publicCode !== c.publicCode) fail(`La unidad ${pad(c.serial)} no corresponde al código público del manifiesto.`);
      if (m.kind === "INITIAL" && u!.activationCards.length) fail(`La unidad ${pad(c.serial)} ya tiene tarjeta registrada: usa una reposición.`);
    }
    const imp = await tx.productActivationCardImport.create({ data: { batchId: b.id, kind: m.kind, manifestSha256: m.sha256, cardCount: m.cards.length,
      reason, importedByUserId: input.actorUserId, derivationVersion: m.derivation.version, keyId: m.derivation.keyId, keyPurpose: m.derivation.keyPurpose } });
    let revoked: string | null = null; let unreconciled = false;
    if (m.kind === "REPLACEMENT") {
      const c = m.cards[0]; const u = bySerial.get(c.serial)!;
      await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${u.id} FOR UPDATE`;
      if (await tx.productCardQuarantine.count({ where: { unitId: u.id, releasedAt: null } }))
        fail(`La unidad ${pad(c.serial)} está en cuarentena por una tarjeta extraviada: no se repone hasta liberar la cuarentena (tarjeta recuperada y destruida).`);
      const next = u.activationCards.reduce((x, y) => Math.max(x, y.cardSeq), 0) + 1;
      if (c.cardSeq !== next) fail(`La reposición de la unidad ${pad(c.serial)} debe ser la tarjeta ${next}.`);
      const active = u.activationCards.find(x => x.status === "ACTIVE");
      if (active) {
        // Reposición por DAÑO: la tarjeta anterior se anula con constancia de destrucción.
        if (input.destructionConfirmed !== true) fail("Confirma que la tarjeta dañada fue destruida físicamente antes de reponerla. Si está extraviada, repórtala como extraviada.");
        const now = new Date();
        await tx.productActivationCard.update({ where: { id: active.id }, data: { status: "REVOKED", revokedAt: now, revokedByUserId: input.actorUserId, revokeReason: reason,
          revokeKind: "DAMAGED", destructionConfirmedAt: now, destructionConfirmedByUserId: input.actorUserId, destructionWitness: witness } });
        revoked = active.id;
      } else if (!(await tx.productCardQuarantine.count({ where: { unitId: u.id, releasedAt: { not: null } } }))) {
        fail(`La unidad ${pad(c.serial)} no tiene una tarjeta vigente que reponer.`);
      }
      await tx.productActivationCard.create({ data: { unitId: u.id, importId: imp.id, cardSeq: c.cardSeq, reconcileSha256: c.reconcileSha256 } });
      // Una unidad conciliada con la tarjeta anulada deja de estarlo: debe conciliarse con la nueva.
      if (u.productionStatus === "RECONCILED") { await tx.productUnit.update({ where: { id: u.id }, data: { productionStatus: "QC_APPROVED", reconcileAttemptId: null } }); unreconciled = true; }
    } else {
      await tx.productActivationCard.createMany({ data: m.cards.map(c => ({ unitId: bySerial.get(c.serial)!.id, importId: imp.id, cardSeq: 1, reconcileSha256: c.reconcileSha256 })) });
    }
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: m.kind === "INITIAL" ? "PRODUCTION_CARD_IMPORT" : "PRODUCTION_CARD_REPLACE",
      entityType: "ProductionBatch", entityId: b.id, metadata: JSON.stringify({ ref: b.ref, sha256: m.sha256, cards: m.cards.length,
        keyId: m.derivation.keyId, keyPurpose: m.derivation.keyPurpose,
        ...(m.kind === "REPLACEMENT" ? { serial: m.cards[0].serial, cardSeq: m.cards[0].cardSeq, revokedCardId: revoked, revokeKind: revoked ? "DAMAGED" : null,
          destructionWitness: witness, unreconciled, reason } : {}) }) } });
    return { importId: imp.id, created: m.cards.length, alreadyImported: false, kind: m.kind, sha256: m.sha256, unreconciled };
  }).catch(e => { if (isUnique(e)) fail("Un código de conciliación ya está registrado en otra tarjeta: el manifiesto no se importa."); throw e; });
}

// ─── Tarjeta EXTRAVIADA: anulación + cuarentena ─────────────────────────────────────────────────────────
/**
 * Anula la tarjeta vigente por EXTRAVÍO y deja la unidad en cuarentena. Su código privado podría seguir circulando:
 * la unidad no se concilia ni recibe tarjeta nueva hasta liberar la cuarentena. Si estaba conciliada, deja de estarlo.
 * Mientras la cuarentena esté abierta, la chapita tampoco puede ACTIVARSE (lib/pet/repo.ts, lockClaimableTag): el bloqueo
 * exclusivo de la unidad serializa este reporte con una activación simultánea. Si la chapita ya estaba activada, su
 * código privado ya fue consumido y la tarjeta extraviada no sirve para activar (se registra en la auditoría).
 */
export async function reportLostCard(input: { batchId: string; serial: number; reason: string; actorUserId: string }, db: Db = prisma) {
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 10 || reason.length > LIMITS.reason) fail("El motivo es obligatorio (10 a 300 caracteres).");
  await assertNoPrivateCode(db, { Motivo: reason });
  return db.$transaction(async tx => {
    const u = await tx.productUnit.findUnique({ where: { batchId_serial: { batchId: input.batchId, serial: input.serial } }, select: { id: true, batch: { select: { ref: true } } } });
    if (!u) fail("Unidad inexistente en este lote.");
    await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${u!.id} FOR UPDATE`;
    const unit = await tx.productUnit.findUniqueOrThrow({ where: { id: u!.id }, select: { productionStatus: true, petTag: { select: { status: true } } } });
    const card = await tx.productActivationCard.findFirst({ where: { unitId: u!.id, status: "ACTIVE" } });
    if (!card) fail("La unidad no tiene una tarjeta vigente que reportar como extraviada.");
    // Un intento de conciliación real abierto de esta unidad se interrumpe (su tarjeta deja de ser válida).
    for (const a of await tx.productReconcileAttempt.findMany({ where: { unitId: u!.id, closedAt: null } }))
      await step(tx, a, { requestId: `lost-${randomUUID()}`, fp: fingerprint("lost", a.seq, null) }, {}, { result: "INTERRUPTED", reasons: ["INTERRUPTED"] });
    const now = new Date();
    await tx.productActivationCard.update({ where: { id: card!.id }, data: { status: "REVOKED", revokedAt: now, revokedByUserId: input.actorUserId, revokeReason: reason, revokeKind: "LOST" } });
    const q = await tx.productCardQuarantine.create({ data: { unitId: u!.id, cardId: card!.id, reason, createdByUserId: input.actorUserId, createdAt: now } });
    const unreconciled = unit.productionStatus === "RECONCILED";
    if (unreconciled) await tx.productUnit.update({ where: { id: u!.id }, data: { productionStatus: "QC_APPROVED", reconcileAttemptId: null } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_CARD_LOST", entityType: "ProductUnit", entityId: u!.id,
      metadata: JSON.stringify({ batch: u!.batch.ref, serial: input.serial, cardSeq: card!.cardSeq, quarantineId: q.id, unreconciled, reason,
        tagAlreadyActivated: !!unit.petTag && unit.petTag.status !== "UNASSIGNED" }) } });
    return { quarantineId: q.id, cardSeq: card!.cardSeq, unreconciled, tagAlreadyActivated: !!unit.petTag && unit.petTag.status !== "UNASSIGNED" };
  });
}

/** Libera la cuarentena SOLO con constancia de que la tarjeta extraviada fue recuperada y destruida. */
export async function releaseCardQuarantine(input: { batchId: string; serial: number; reason: string; recoveredAndDestroyed: boolean; actorUserId: string }, db: Db = prisma) {
  const reason = String(input.reason ?? "").trim();
  if (input.recoveredAndDestroyed !== true) fail("Solo se libera la cuarentena si la tarjeta extraviada fue recuperada y destruida. Si no aparece, la unidad permanece en cuarentena.");
  if (reason.length < 10 || reason.length > LIMITS.reason) fail("El motivo es obligatorio (10 a 300 caracteres).");
  await assertNoPrivateCode(db, { Motivo: reason });
  return db.$transaction(async tx => {
    const u = await tx.productUnit.findUnique({ where: { batchId_serial: { batchId: input.batchId, serial: input.serial } }, select: { id: true, batch: { select: { ref: true } } } });
    if (!u) fail("Unidad inexistente en este lote.");
    await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${u!.id} FOR UPDATE`;
    const q = await tx.productCardQuarantine.findFirst({ where: { unitId: u!.id, releasedAt: null } });
    if (!q) fail("La unidad no está en cuarentena.");
    await tx.productCardQuarantine.update({ where: { id: q!.id }, data: { releasedAt: new Date(), releasedByUserId: input.actorUserId, releaseReason: reason } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_CARD_QUARANTINE_RELEASE", entityType: "ProductUnit", entityId: u!.id,
      metadata: JSON.stringify({ batch: u!.batch.ref, serial: input.serial, quarantineId: q!.id, reason }) } });
    return { released: true };
  });
}

// ─── Utilidades de intento ───────────────────────────────────────────────────────────────────────────────
async function loadSession(db: Db | Tx, sessionId: string, actorUserId: string) {
  const s = await db.productionStationSession.findUnique({ where: { id: sessionId } });
  if (!s || s.operatorUserId !== actorUserId) fail("Sesión de producción inexistente o de otro operador.");
  if (s!.closedAt) fail("La sesión de producción está cerrada. Inicia una nueva.");
  if (s!.expiresAt <= new Date()) fail("La sesión de producción venció. Inicia una nueva.");
  if (s!.method === "SIMULATED" && !simulationAllowed()) fail(SIM_FORBIDDEN);
  return s!;
}

async function addEvent(tx: Tx, attemptId: string, e: Omit<Prisma.ProductReconcileEventUncheckedCreateInput, "attemptId" | "seq">) {
  const last = await tx.productReconcileEvent.aggregate({ where: { attemptId }, _max: { seq: true } });
  await tx.productReconcileEvent.create({ data: { ...e, attemptId, seq: (last._max.seq ?? 0) + 1 } });
}

async function unitView(tx: Tx | Db, a: Pick<Attempt, "unitId" | "serial" | "expectedUrl">, statusOverride?: string): Promise<ReconcileUnitView | null> {
  if (!a.unitId) return null;
  const u = await tx.productUnit.findUnique({ where: { id: a.unitId }, select: { productionStatus: true, sku: { select: { sku: true } }, petTag: { select: { publicCode: true } },
    activationCards: { where: { status: "ACTIVE" }, select: { cardSeq: true } } } });
  return u && { serial: a.serial!, skuCode: u.sku?.sku ?? null, publicCode: u.petTag?.publicCode ?? "", expectedUrl: a.expectedUrl!,
    status: statusOverride ?? u.productionStatus, cardSeq: u.activationCards[0]?.cardSeq ?? null };
}

function respond(a: Pick<Attempt, "id" | "seq" | "step" | "simulated" | "result" | "reasons" | "expectedUid">, unit: ReconcileUnitView | null, notices: string[] = []): ReconcileResponse {
  return { attemptId: a.id, seq: a.seq, step: a.step, simulated: a.simulated, result: a.result, reasons: a.reasons, messages: a.reasons.map(reconcileText),
    notices: notices.map(reconcileText), unit, simExpectedUid: a.simulated ? a.expectedUid : null };
}

type Req = { requestId: string; fp: string };
const fingerprint = (op: string, seq: number, payload: unknown) => sha256Hex(JSON.stringify([op, seq, payload ?? null]));

/**
 * Avanza el intento UNA vez (seq + 1) guardando en la misma escritura la respuesta y la clave de idempotencia.
 * Si `close` se indica, cierra el intento (evento CLOSE) y, con RECONCILED real, concilia la unidad.
 */
async function step(tx: Tx, a: Attempt, req: Req, data: Prisma.ProductReconcileAttemptUncheckedUpdateInput,
  close: { result: ReconcileResult; reasons: string[] } | null, notices: string[] = []): Promise<ReconcileResponse> {
  if (close) await addEvent(tx, a.id, { type: "CLOSE", ok: close.result === "RECONCILED", classification: close.result, detail: close.reasons.join(",").slice(0, 160) || null });
  const next = { ...a, ...data, seq: a.seq + 1, ...(close ? { step: "CLOSED" as const, result: close.result, reasons: close.reasons } : {}) } as Attempt;
  const reconcile = close?.result === "RECONCILED" && !a.simulated;
  const res = respond(next, await unitView(tx, a, reconcile ? "RECONCILED" : undefined), notices);
  await tx.productReconcileAttempt.update({ where: { id: a.id }, data: { ...data, seq: a.seq + 1,
    ...(close ? { step: "CLOSED", closedAt: new Date(), result: close.result, reasons: close.reasons } : {}),
    lastRequestId: req.requestId, lastRequestSha256: req.fp, lastResponse: res as unknown as Prisma.InputJsonValue } });
  if (reconcile) await tx.productUnit.update({ where: { id: a.unitId! }, data: { productionStatus: "RECONCILED", reconcileAttemptId: a.id } });
  return res;
}

/** Cierra como INTERRUMPIDO los intentos abiertos vencidos (o todos los de una sesión con force). Nunca retiene la unidad. */
export async function expireStaleReconcile(db: Db, scope: { attemptId?: string; sessionId?: string; batchId?: string; force?: boolean }) {
  const now = new Date();
  const stale = await db.productReconcileAttempt.findMany({ where: { closedAt: null,
    ...(scope.attemptId ? { id: scope.attemptId } : {}), ...(scope.sessionId ? { sessionId: scope.sessionId } : {}), ...(scope.batchId ? { batchId: scope.batchId } : {}),
    ...(scope.force ? {} : { OR: [{ expiresAt: { lte: now } }, { session: { closedAt: { not: null } } }, { session: { expiresAt: { lte: now } } }] }) }, select: { id: true } });
  for (const { id } of stale) {
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "ProductReconcileAttempt" WHERE "id" = ${id} FOR UPDATE`;
      const a = await tx.productReconcileAttempt.findUnique({ where: { id } });
      if (!a || a.closedAt) return;
      await step(tx, a, { requestId: `expire-${randomUUID()}`, fp: fingerprint("expire", a.seq, null) }, {}, { result: "INTERRUPTED", reasons: ["INTERRUPTED"] });
    });
  }
  return stale.length;
}

// ─── Paso 1: QR de la chapita ────────────────────────────────────────────────────────────────────────────
export async function reconcileScanQr(input: { sessionId: string; qrText: string; requestId: string; actorUserId: string }, db: Db = prisma): Promise<ReconcileResponse> {
  const session = await loadSession(db, input.sessionId, input.actorUserId);
  await expireStaleReconcile(db, { sessionId: session.id });
  const text = String(input.qrText ?? "").slice(0, LIMITS.qrText);
  const req: Req = { requestId: input.requestId, fp: fingerprint("scanQr", 0, text) };
  const replay = await db.productReconcileAttempt.findFirst({ where: { sessionId: session.id, lastRequestId: input.requestId } });
  if (replay && replay.lastRequestSha256 !== req.fp) fail(REUSED_KEY);
  if (replay?.lastResponse) return replay.lastResponse as unknown as ReconcileResponse;
  const batch = await db.productionBatch.findUnique({ where: { id: session.batchId }, select: { manifestOrigin: true } });
  const qr = parseQr(text);
  const simulated = session.method === "SIMULATED";
  let reason: string | null = null; let qrClass = "UNIT"; let unitId: string | null = null;
  if (qr.kind === "INVALID") { reason = parseCardScan(text).kind === "CARD" ? "QR_IS_CARD" : "QR_INVALID"; qrClass = parseCardScan(text).kind === "CARD" ? "CARD_QR" : "INVALID"; }
  else if (qr.kind === "PET_NFC") { reason = "QR_IS_NFC_URL"; qrClass = "NFC_URL"; }
  else if (qr.origin !== batch!.manifestOrigin) { reason = "QR_UNKNOWN"; qrClass = "UNKNOWN"; }
  else {
    const tag = await db.petTag.findUnique({ where: { publicCode: qr.code }, select: { productUnit: { select: { id: true, batchId: true } } } });
    if (!tag?.productUnit) { reason = "QR_UNKNOWN"; qrClass = "UNKNOWN"; }
    else if (tag.productUnit.batchId !== session.batchId) { reason = "QR_OTHER_BATCH"; qrClass = "OTHER_BATCH"; }
    else unitId = tag.productUnit.id;
  }
  const code = qr.kind === "INVALID" ? null : qr.code;
  const now = new Date(); const expiresAt = new Date(now.getTime() + ATTEMPT_MINUTES * 60_000);
  const id = `rc${randomUUID().replace(/-/g, "")}`;
  try {
    return await db.$transaction(async tx => {
      if (!unitId) {
        const a = await tx.productReconcileAttempt.create({ data: { id, sessionId: session.id, batchId: session.batchId, operatorUserId: input.actorUserId, simulated,
          qrClass, qrCode: code, startedAt: now, expiresAt, seq: 1, lastRequestId: input.requestId, lastRequestSha256: req.fp } });
        await addEvent(tx, a.id, { type: "QR", ok: false, readCode: code, classification: qrClass, detail: reason });
        return step(tx, a, req, {}, { result: "BLOCKED", reasons: [reason!] });
      }
      await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${unitId} FOR UPDATE`;
      const u = await tx.productUnit.findUniqueOrThrow({ where: { id: unitId }, select: { serial: true, productionStatus: true, chipUid: true, petTag: { select: { publicCode: true, status: true } },
        activationCards: { where: { status: "ACTIVE" }, select: { id: true } } } });
      const last = await tx.productReconcileAttempt.aggregate({ where: { unitId }, _max: { attemptNo: true } });
      let block: string | null = null; let grantId: string | null = null;
      if (u.petTag!.status !== "UNASSIGNED") block = "SOURCE_NOT_ELIGIBLE";
      else if (u.productionStatus === "RECONCILED") block = "ALREADY_RECONCILED";
      else if (u.productionStatus !== "QC_APPROVED" || !u.chipUid) block = "NOT_QC_APPROVED";
      else if (await tx.productCardQuarantine.count({ where: { unitId, releasedAt: null } })) block = "CARD_LOST_QUARANTINE";
      else if (!u.activationCards.length) block = "NO_ACTIVE_CARD";
      // Otro dispositivo concilia esta unidad ahora: se rechaza sin registrar (el índice único lo garantiza también).
      else if (!simulated && await tx.productReconcileAttempt.count({ where: { unitId, closedAt: null, simulated: false } })) fail(TEXT.UNIT_BUSY);
      else if (await held(tx, unitId)) {
        const g = simulated ? null : await tx.productReconcileGrant.findFirst({ where: { unitId, expiresAt: { gt: now }, attempt: null }, orderBy: { createdAt: "desc" } });
        if (g) grantId = g.id; else block = "NEEDS_RECONCILE_GRANT";
      }
      const a = await tx.productReconcileAttempt.create({ data: { id, sessionId: session.id, batchId: session.batchId, unitId, operatorUserId: input.actorUserId, simulated,
        attemptNo: (last._max.attemptNo ?? 0) + 1, grantId, qrClass, qrCode: code, serial: u.serial, expectedUrl: nfcUrlFor(batch!.manifestOrigin, u.petTag!.publicCode),
        expectedUid: u.chipUid, startedAt: now, expiresAt, seq: 1, lastRequestId: input.requestId, lastRequestSha256: req.fp } });
      await addEvent(tx, a.id, { type: "QR", ok: !block, readCode: code, classification: "UNIT", detail: block });
      if (block) return step(tx, a, req, {}, { result: "BLOCKED", reasons: [block] });
      return step(tx, a, req, {}, null);
    });
  } catch (e) {
    if (isUnique(e)) fail("La unidad se está conciliando en otro dispositivo.");
    throw e;
  }
}
/** Retenida: su último intento real que terminó en discrepancia o conciliación fue una discrepancia (sin conciliación posterior). */
async function held(tx: Tx | Db, unitId: string) {
  const last = await tx.productReconcileAttempt.findFirst({ where: { unitId, simulated: false, result: { in: ["MISMATCH", "RECONCILED"] } }, orderBy: { attemptNo: "desc" }, select: { result: true } });
  return last?.result === "MISMATCH";
}

type StepCtx = { sessionId: string; attemptId: string; requestId: string; seq: number; actorUserId: string };

async function runStep(db: Db, ctx: StepCtx, op: string, payload: unknown, fn: (tx: Tx, a: Attempt, req: Req) => Promise<ReconcileResponse>) {
  const req: Req = { requestId: ctx.requestId, fp: fingerprint(op, ctx.seq, payload) };
  await expireStaleReconcile(db, { attemptId: ctx.attemptId });
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT "id" FROM "ProductReconcileAttempt" WHERE "id" = ${ctx.attemptId} FOR UPDATE`;
    const a = await tx.productReconcileAttempt.findUnique({ where: { id: ctx.attemptId } });
    if (!a || a.sessionId !== ctx.sessionId || a.operatorUserId !== ctx.actorUserId) fail("Intento inexistente, de otra sesión o de otro operador.");
    if (a!.lastRequestId === ctx.requestId) {
      if (a!.lastRequestSha256 !== req.fp) fail(REUSED_KEY);
      if (a!.lastResponse) return a!.lastResponse as unknown as ReconcileResponse;
    }
    if (a!.closedAt) fail(a!.result === "INTERRUPTED" ? "El intento venció y fue cerrado. Vuelve a escanear la chapita." : "El intento ya está cerrado.");
    await loadSession(tx, ctx.sessionId, ctx.actorUserId);
    if (a!.seq !== ctx.seq) fail("Acción antigua o repetida: el intento avanzó. Actualiza la pantalla.");
    if (a!.unitId && !a!.simulated) await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${a!.unitId} FOR UPDATE`;
    return fn(tx, a!, req);
  });
}

const failedTries = (tx: Tx, attemptId: string, type: "NFC_READ" | "CARD") => tx.productReconcileEvent.count({ where: { attemptId, type, ok: false } });

// ─── Paso 2: lectura NFC (sin escribir) ──────────────────────────────────────────────────────────────────
export async function reconcileReadNfc(ctx: StepCtx & { reading: RawReading }, db: Db = prisma) {
  return runStep(db, ctx, "readNfc", ctx.reading, async (tx, a, req) => {
    if (a.step !== "IDENTIFIED") fail("Paso no válido: el chip ya se verificó.");
    const r = ctx.reading;
    // P3c.1 — tres clases de resultado, cada una registrada con su evidencia (sin códigos privados: el chip solo
    // contiene la URL pública; se guarda la cantidad y el tipo de registros y la huella SHA-256 del contenido):
    //  · ERROR técnico de lectura o lectura VACÍA del chip correcto → reintento dentro del MISMO intento (y de la misma
    //    autorización), hasta MAX_RETRIES lecturas fallidas en total.
    //  · Discrepancia REAL (UID ausente o distinto, o contenido presente que no es exactamente la URL de esta chapita)
    //    → discrepancia inmediata y retención. Nunca se aprueba sin UID + contenido completos.
    if (!r.ok) {
      await addEvent(tx, a.id, { type: "NFC_READ", ok: false, classification: "READ_ERROR", detail: r.errorName });
      if (r.errorName === "AbortError") return step(tx, a, req, {}, { result: "CANCELLED", reasons: ["CANCELLED"] });
      if (await failedTries(tx, a.id, "NFC_READ") >= MAX_RETRIES) return step(tx, a, req, {}, { result: "BLOCKED", reasons: ["NFC_READ_FAILED", "TOO_MANY_RETRIES"] });
      return step(tx, a, req, {}, null, ["NFC_READ_FAILED"]);
    }
    const sum = summarize(r);
    const evidence = { uid: sum.uid || null, readCode: sum.readCode, recordCount: sum.recordCount, recordType: sum.recordType, contentSha256: sum.contentSha256 };
    let mismatch: string | null = null;
    if (!sum.uid) mismatch = "UID_MISSING";
    else if (sum.uid !== a.expectedUid) {
      const other = await tx.productUnit.findUnique({ where: { chipUid: sum.uid }, select: { serial: true, batchId: true } });
      mismatch = other ? `CHIP_OF_OTHER_UNIT:${pad(other.serial)}` : "CHIP_MISMATCH";
    } else if (sum.recordCount === 0) {
      // Chip correcto (mismo UID) sin registros: lectura incompleta (chip retirado o movido durante la lectura NDEF).
      await addEvent(tx, a.id, { type: "NFC_READ", ok: false, ...evidence, classification: "EMPTY_READ", detail: "NFC_READ_EMPTY" });
      if (await failedTries(tx, a.id, "NFC_READ") >= MAX_RETRIES)
        // Tres lecturas fallidas y la última vacía: el contenido pudo borrarse → discrepancia real, con retención.
        return step(tx, a, req, { nfcUid: sum.uid }, { result: "MISMATCH", reasons: ["NFC_EMPTY_REPEATED", "TOO_MANY_RETRIES"] });
      return step(tx, a, req, {}, null, ["NFC_READ_EMPTY"]);
    } else if (sum.recordCount !== 1 || sum.recordType !== "url" || sum.contentSha256 !== sha256Hex(a.expectedUrl!) || sum.readCode !== a.qrCode) {
      mismatch = sum.readCode && sum.readCode !== a.qrCode ? "NFC_CONTENT_OTHER_IDENTITY" : "NFC_CONTENT_MISMATCH";
    }
    await addEvent(tx, a.id, { type: "NFC_READ", ok: !mismatch, ...evidence, classification: mismatch ? "MISMATCH" : "APPROVED_CHIP", detail: mismatch });
    if (mismatch) return step(tx, a, req, { nfcUid: sum.uid || null }, { result: "MISMATCH", reasons: [mismatch] });
    return step(tx, a, req, { nfcUid: sum.uid, step: "NFC_VERIFIED" }, null);
  });
}

// ─── Paso 3: QR de conciliación de la tarjeta ────────────────────────────────────────────────────────────
export async function reconcileScanCard(ctx: StepCtx & { cardText: string }, db: Db = prisma) {
  const text = String(ctx.cardText ?? "").slice(0, 200);
  const scan = parseCardScan(text);
  // La huella de idempotencia usa el SHA-256 de lo leído: ni el código de conciliación ni un posible código privado se guardan.
  return runStep(db, ctx, "scanCard", sha256Hex(text), async (tx, a, req) => {
    if (a.step !== "NFC_VERIFIED") fail("Paso no válido: primero verifica el chip.");
    const retry = async (cls: string, reason: string) => {
      await addEvent(tx, a.id, { type: "CARD", ok: false, classification: cls, detail: reason });
      if (await failedTries(tx, a.id, "CARD") >= MAX_RETRIES) return step(tx, a, req, {}, { result: "BLOCKED", reasons: [reason, "TOO_MANY_RETRIES"] });
      return step(tx, a, req, {}, null, [reason]);
    };
    if (scan.kind === "PET_URL") return retry("UNIT_QR", "CARD_IS_UNIT_QR");
    if (scan.kind === "LOOKS_PRIVATE") return retry("LOOKS_PRIVATE", "CARD_LOOKS_PRIVATE");
    if (scan.kind === "INVALID") return retry("INVALID", "CARD_INVALID");
    if (scan.kind === "OBSOLETE") return retry("OBSOLETE", "CARD_OBSOLETE");
    const card = await tx.productActivationCard.findUnique({ where: { reconcileSha256: await reconcileSha256(scan.code) },
      select: { id: true, unitId: true, status: true, cardSeq: true, unit: { select: { serial: true, batchId: true } } } });
    let mismatch: string | null = null;
    if (!card) mismatch = "CARD_UNKNOWN";
    else if (card.unitId !== a.unitId) mismatch = `CARD_OF_OTHER_UNIT:${card.unit.batchId === a.batchId ? pad(card.unit.serial) : "otro lote"}`;
    else if (card.status !== "ACTIVE") mismatch = "CARD_REVOKED";
    await addEvent(tx, a.id, { type: "CARD", ok: !mismatch, cardId: card?.id ?? null, classification: mismatch ? mismatch.split(":")[0] : "OK",
      detail: card ? `tarjeta ${card.cardSeq} de la unidad ${pad(card.unit.serial)}` : null });
    if (mismatch) return step(tx, a, req, card && card.unitId === a.unitId ? { cardId: card.id } : {}, { result: "MISMATCH", reasons: [mismatch] });
    // E1.9: la chapita pudo retirarse o activarse después del primer paso. La activación bloquea la chapita y espera esta unidad.
    if (!await tx.productUnit.count({ where: { id: a.unitId!, petTag: { status: "UNASSIGNED" } } })) return step(tx, a, req, {}, { result: "BLOCKED", reasons: ["SOURCE_NOT_ELIGIBLE"] });
    return step(tx, a, req, { cardId: card!.id }, { result: "RECONCILED", reasons: [] });
  });
}

export async function reconcileCancel(ctx: StepCtx, db: Db = prisma) {
  return runStep(db, ctx, "cancel", null, (tx, a, req) => step(tx, a, req, {}, { result: "CANCELLED", reasons: ["CANCELLED"] }));
}

/** Estado al (re)abrir la página: retoma el intento abierto de la sesión, si existe. */
export async function reconcileState(sessionId: string, actorUserId: string, db: Db = prisma) {
  const s = await db.productionStationSession.findUnique({ where: { id: sessionId } });
  if (!s || s.operatorUserId !== actorUserId) return { valid: false as const, reason: "Sesión inexistente o de otro operador." };
  if (s.method === "SIMULATED" && !simulationAllowed()) return { valid: false as const, reason: SIM_FORBIDDEN };
  await expireStaleReconcile(db, { sessionId });
  if (s.closedAt || s.expiresAt <= new Date()) { await expireStaleReconcile(db, { sessionId, force: true }); return { valid: false as const, reason: "La sesión terminó." }; }
  const open = await db.productReconcileAttempt.findFirst({ where: { sessionId, closedAt: null } });
  return { valid: true as const, method: s.method, resumed: open ? ((open.lastResponse as unknown as ReconcileResponse) ?? respond(open, await unitView(db, open))) : null };
}

// ─── Autorización para volver a conciliar una unidad retenida ────────────────────────────────────────────
export async function grantReconcileRetry(input: { batchId: string; serial: number; reason: string; actorUserId: string; hours?: number }, db: Db = prisma) {
  const reason = String(input.reason ?? "").trim();
  if (reason.length < 10 || reason.length > LIMITS.reason) fail("El motivo es obligatorio (10 a 300 caracteres).");
  await assertNoPrivateCode(db, { Motivo: reason });
  const hours = Math.min(Math.max(input.hours ?? 4, 1), 24);
  return db.$transaction(async tx => {
    const u = await tx.productUnit.findUnique({ where: { batchId_serial: { batchId: input.batchId, serial: input.serial } }, select: { id: true, productionStatus: true, batch: { select: { ref: true } } } });
    if (!u) fail("Unidad inexistente en este lote.");
    await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "id" = ${u!.id} FOR UPDATE`;
    if (u!.productionStatus !== "QC_APPROVED" || !(await held(tx, u!.id))) fail("Solo se autoriza una nueva conciliación de unidades retenidas por una discrepancia.");
    const now = new Date();
    const g = await tx.productReconcileGrant.create({ data: { unitId: u!.id, reason, grantedByUserId: input.actorUserId, createdAt: now, expiresAt: new Date(now.getTime() + hours * 3_600_000) } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_RECONCILE_GRANT", entityType: "ProductUnit", entityId: u!.id,
      metadata: JSON.stringify({ batch: u!.batch.ref, serial: input.serial, reason, expiresAt: g.expiresAt.toISOString() }) } });
    return { grantId: g.id, expiresAt: g.expiresAt.toISOString() };
  });
}

// ─── Consulta e historial ────────────────────────────────────────────────────────────────────────────────
export async function getReconcileOverview(batchId: string, db: Db = prisma) {
  const batch = await db.productionBatch.findUnique({ where: { id: batchId }, select: { id: true, ref: true, label: true, status: true, unitCount: true, petTagBatch: { select: { kind: true } } } });
  if (!batch) return null;
  await expireStaleReconcile(db, { batchId });
  const [statusRows, cards, imports, attempts, grants, units, quarantines, revokedKinds] = await Promise.all([
    db.productUnit.groupBy({ by: ["productionStatus"], where: { batchId }, _count: { _all: true } }),
    db.productActivationCard.groupBy({ by: ["status"], where: { unit: { batchId } }, _count: { _all: true } }),
    db.productActivationCardImport.findMany({ where: { batchId }, orderBy: { importedAt: "desc" }, select: { id: true, kind: true, manifestSha256: true, cardCount: true, reason: true, importedAt: true, keyId: true, keyPurpose: true } }),
    db.productReconcileAttempt.findMany({ where: { batchId }, orderBy: { startedAt: "desc" }, take: 60,
      select: { id: true, serial: true, result: true, reasons: true, simulated: true, startedAt: true, closedAt: true, grantId: true } }),
    db.productReconcileGrant.findMany({ where: { unit: { batchId } }, orderBy: { createdAt: "desc" }, take: 20, select: { id: true, reason: true, createdAt: true, expiresAt: true, unit: { select: { serial: true } }, attempt: { select: { id: true } } } }),
    db.productUnit.findMany({ where: { batchId }, select: { id: true, serial: true, productionStatus: true } }),
    db.productCardQuarantine.findMany({ where: { unit: { batchId } }, orderBy: { createdAt: "desc" },
      select: { id: true, reason: true, createdAt: true, releasedAt: true, releaseReason: true, unit: { select: { serial: true } }, card: { select: { cardSeq: true } } } }),
    db.productActivationCard.groupBy({ by: ["revokeKind"], where: { unit: { batchId }, status: "REVOKED" }, _count: { _all: true } }),
  ]);
  const counts: Record<string, number> = {};
  for (const r of statusRows) counts[r.productionStatus] = r._count._all;
  const heldUnits: number[] = [];
  for (const u of units.filter(x => x.productionStatus === "QC_APPROVED")) {
    const last = await db.productReconcileAttempt.findFirst({ where: { unitId: u.id, simulated: false, result: { in: ["MISMATCH", "RECONCILED"] } }, orderBy: { attemptNo: "desc" }, select: { result: true } });
    if (last?.result === "MISMATCH") heldUnits.push(u.serial);
  }
  const real = attempts.filter(a => !a.simulated && a.closedAt);
  return {
    batch: { id: batch.id, ref: batch.ref, label: batch.label, status: batch.status, unitCount: batch.unitCount, sourceKind: batch.petTagBatch?.kind ?? null },
    counts: { reconciled: counts.RECONCILED ?? 0, pending: counts.QC_APPROVED ?? 0, notApproved: batch.unitCount - (counts.RECONCILED ?? 0) - (counts.QC_APPROVED ?? 0) },
    cards: { active: cards.find(c => c.status === "ACTIVE")?._count._all ?? 0, revoked: cards.find(c => c.status === "REVOKED")?._count._all ?? 0,
      damaged: revokedKinds.find(r => r.revokeKind === "DAMAGED")?._count._all ?? 0, lost: revokedKinds.find(r => r.revokeKind === "LOST")?._count._all ?? 0 },
    quarantined: quarantines.filter(q => !q.releasedAt).map(q => q.unit.serial).sort((a, b) => a - b),
    quarantines: quarantines.map(q => ({ id: q.id, serial: q.unit.serial, cardSeq: q.card.cardSeq, reason: q.reason, createdAt: q.createdAt.toISOString(),
      releasedAt: q.releasedAt?.toISOString() ?? null, releaseReason: q.releaseReason })),
    imports: imports.map(i => ({ ...i, importedAt: i.importedAt.toISOString() })),
    held: heldUnits.sort((a, b) => a - b),
    metrics: { attempts: real.length, reconciled: real.filter(a => a.result === "RECONCILED").length, mismatches: real.filter(a => a.result === "MISMATCH").length },
    recent: attempts.map(a => ({ id: a.id, serial: a.serial, result: a.result, reasons: a.reasons, messages: a.reasons.map(reconcileText), simulated: a.simulated,
      startedAt: a.startedAt.toISOString(), withGrant: !!a.grantId })),
    grants: grants.map(g => ({ id: g.id, serial: g.unit.serial, reason: g.reason, createdAt: g.createdAt.toISOString(), expiresAt: g.expiresAt.toISOString(), used: !!g.attempt })),
  };
}

export const RECONCILE_CSV_COLUMNS = ["intento", "entorno", "inicio_utc", "cierre_utc", "inicio_chile", "cierre_chile", "duracion_s", "sesion", "dispositivo", "operador", "lote",
  "numero", "intento_unidad", "con_autorizacion", "qr_codigo", "uid_esperado", "uid_leido", "tarjeta", "resultado", "motivos", "eventos"];

/** Historial completo del lote. Nunca contiene códigos privados ni de conciliación. */
export async function exportReconcileCsv(batchId: string, db: Db = prisma) {
  const batch = await db.productionBatch.findUnique({ where: { id: batchId }, select: { ref: true } });
  if (!batch) fail("Lote inexistente.");
  const rows = await db.productReconcileAttempt.findMany({ where: { batchId }, orderBy: { startedAt: "asc" },
    include: { session: { select: { deviceLabel: true } }, card: { select: { cardSeq: true } }, events: { orderBy: { seq: "asc" } } } });
  const lines = rows.map(a => [a.id, a.simulated ? "SIMULACIÓN" : "HARDWARE REAL", a.startedAt.toISOString(), a.closedAt?.toISOString() ?? "", chileIso(a.startedAt),
    a.closedAt ? chileIso(a.closedAt) : "", a.closedAt ? ((a.closedAt.getTime() - a.startedAt.getTime()) / 1000).toFixed(1) : "", a.sessionId, a.session.deviceLabel,
    a.operatorUserId, batch!.ref, a.serial ?? "", a.attemptNo ?? "", a.grantId ? "sí" : "", a.qrCode ?? "", a.expectedUid ?? "", a.nfcUid ?? "", a.card ? `T${a.card.cardSeq}` : "",
    a.result ?? "ABIERTO", a.reasons.join(" "),
    a.events.map(e => `${e.seq}:${e.type}:${e.ok ? "ok" : "no"}${e.uid ? `:${e.uid}` : ""}${e.classification ? `:${e.classification}` : ""}`).join(" | ")].map(csvCell).join(","));
  return { filename: `conciliacion-${batch!.ref}.csv`, csv: `﻿${[RECONCILE_CSV_COLUMNS.join(","), ...lines].join("\r\n")}\r\n` };
}
