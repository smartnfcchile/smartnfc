// B2.2 · Conservación del registro comercial en PostgreSQL: DRY RUN, anonimización, gestiones y excepciones.
// Solo servidor (SUPERADMIN y el script de mantenimiento). La ejecución destructiva está deshabilitada por defecto:
// exige COMMERCIAL_RETENTION_EXECUTE_ENABLED=1, el texto de confirmación y un SUPERADMIN activo (o el actor de sistema).
// No hay tareas programadas: la futura automatización llamaría a executeCommercialRetention con RETENTION_SYSTEM_ACTOR.
// Alcance: solo esta base. No llega a respaldos, registros de proveedores ni conversaciones de WhatsApp.
import { randomBytes, randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { LIMITS, type RequestStatus } from "./rules";
import {
  ANONYMIZED_NAME, RETENTION_CONFIRM_TEXT, RETENTION_MONTHS, RETENTION_SYSTEM_ACTOR, candidateCutoff, classifyRetention,
  type RetentionFacts,
} from "./retention";

export const retentionExecutionEnabled = () => process.env.COMMERCIAL_RETENTION_EXECUTE_ENABLED === "1";
export class RetentionError extends Error {}

const FACTS = { id: true, folio: true, status: true, createdAt: true, lastCommercialActivityAt: true, retentionHoldReason: true, anonymizedAt: true } as const;
type Tx = Prisma.TransactionClient;

async function assertActor(tx: Tx | typeof prisma, actorUserId: string, allowSystem: boolean) {
  if (allowSystem && actorUserId === RETENTION_SYSTEM_ACTOR) return;
  const u = await tx.user.findUnique({ where: { id: actorUserId }, select: { role: true, isActive: true, status: true } });
  if (!u || u.role !== "SUPERADMIN" || !u.isActive || u.status !== "ACTIVE") throw new RetentionError("Permisos insuficientes. Se requiere rol de SuperAdmin.");
}
const cleanText = (s: string | null | undefined, min: number, msg: string) => {
  const t = (s ?? "").replace(/\r\n/g, "\n").trim();
  if (t.length < min) throw new RetentionError(msg);
  if (t.length > LIMITS.note) throw new RetentionError("Texto demasiado extenso.");
  return t;
};

export type RetentionPlan = {
  evaluatedAt: Date; months: number;
  counts: { total: number; retained: number; expired: number; won: number; hold: number; anonymized: number };
  expired: { id: string; folio: string; status: RequestStatus; lastActivity: Date }[];
};

/** DRY RUN: solo lectura. Identifica las solicitudes vencidas sin modificar nada. */
export async function planCommercialRetention(now = new Date()): Promise<RetentionPlan> {
  const cutoff = candidateCutoff(now);
  const [total, anonymized, won, hold, candidates] = await Promise.all([
    prisma.commercialRequest.count(),
    prisma.commercialRequest.count({ where: { anonymizedAt: { not: null } } }),
    prisma.commercialRequest.count({ where: { anonymizedAt: null, status: "WON" } }),
    prisma.commercialRequest.count({ where: { anonymizedAt: null, status: { not: "WON" }, retentionHoldReason: { not: null } } }),
    prisma.commercialRequest.findMany({
      where: { anonymizedAt: null, status: { not: "WON" }, retentionHoldReason: null, createdAt: { lte: cutoff },
        OR: [{ lastCommercialActivityAt: null }, { lastCommercialActivityAt: { lte: cutoff } }] },
      select: FACTS, orderBy: { createdAt: "asc" },
    }),
  ]);
  const expired = candidates.filter(r => classifyRetention(r as RetentionFacts, now) === "EXPIRED")
    .map(r => ({ id: r.id, folio: r.folio, status: r.status as RequestStatus, lastActivity: r.lastCommercialActivityAt && r.lastCommercialActivityAt > r.createdAt ? r.lastCommercialActivityAt : r.createdAt }));
  return {
    evaluatedAt: now, months: RETENTION_MONTHS, expired,
    counts: { total, anonymized, won, hold, expired: expired.length, retained: total - anonymized - won - hold - expired.length },
  };
}

/** Anonimiza una solicitud vencida, volviendo a comprobar el vencimiento con la fila bloqueada. */
async function anonymizeOne(id: string, now: Date, actorUserId: string, runId: string): Promise<boolean> {
  return prisma.$transaction(async tx => {
    const rows = await tx.$queryRaw<(RetentionFacts & { id: string })[]>`
      SELECT id, status::text AS status, "createdAt", "lastCommercialActivityAt", "retentionHoldReason", "anonymizedAt"
      FROM "CommercialRequest" WHERE id = ${id} FOR UPDATE`;
    if (!rows[0] || classifyRetention(rows[0], now) !== "EXPIRED") return false;
    await tx.commercialRequest.update({
      where: { id },
      data: {
        folio: `ANON-${randomBytes(8).toString("hex").toUpperCase()}`, idempotencyKey: `anon:${randomUUID()}`, fingerprint: `anon:${randomUUID()}`,
        contactName: ANONYMIZED_NAME, organization: null, email: null, phone: null, location: null, answers: {},
        assignedToUserId: null, anonymizedAt: now,
      },
    });
    // Observaciones, comentarios de estado y responsables del historial: se eliminan; quedan solo tipo, estados y fechas.
    await tx.commercialRequestEvent.updateMany({ where: { requestId: id }, data: { note: null } });
    await tx.commercialRequestEvent.create({ data: { requestId: id, kind: "ANONYMIZED", actorUserId } });
    // La auditoría previa guardaba el folio (identificador que conoce el titular): se retira, conservando la acción.
    const logs = await tx.adminAuditLog.findMany({ where: { entityType: "CommercialRequest", entityId: id }, select: { id: true, metadata: true } });
    for (const l of logs) {
      let m: Record<string, unknown> = {};
      try { m = l.metadata ? JSON.parse(l.metadata) : {}; } catch { m = {}; }
      delete m.folio; delete m.assigneeId;
      await tx.adminAuditLog.update({ where: { id: l.id }, data: { metadata: JSON.stringify({ ...m, redacted: "retention" }) } });
    }
    await tx.adminAuditLog.create({ data: { actorUserId, action: "COMMERCIAL_REQUEST_ANONYMIZED", entityType: "CommercialRequest", entityId: id, metadata: JSON.stringify({ runId }) } });
    return true;
  });
}

export type RetentionRunResult = { runId: string; anonymized: number; plan: RetentionPlan };

/** EJECUCIÓN: anonimiza las solicitudes vencidas. Deshabilitada por defecto. Idempotente: repetirla no cambia nada más. */
export async function executeCommercialRetention(opts: { actorUserId: string; confirm: string; now?: Date }): Promise<RetentionRunResult> {
  if (!retentionExecutionEnabled()) throw new RetentionError("La ejecución de la rutina de conservación está deshabilitada.");
  if (opts.confirm !== RETENTION_CONFIRM_TEXT) throw new RetentionError(`Escribe ${RETENTION_CONFIRM_TEXT} para confirmar.`);
  await assertActor(prisma, opts.actorUserId, true);
  const now = opts.now ?? new Date();
  const plan = await planCommercialRetention(now);
  const runId = randomUUID();
  let anonymized = 0;
  for (const r of plan.expired) if (await anonymizeOne(r.id, now, opts.actorUserId, runId)) anonymized++;
  await prisma.adminAuditLog.create({
    data: {
      actorUserId: opts.actorUserId, action: "COMMERCIAL_RETENTION_RUN", entityType: "CommercialRequestRetention", entityId: runId,
      metadata: JSON.stringify({ mode: "EXECUTE", months: RETENTION_MONTHS, evaluatedAt: now.toISOString(), anonymized, candidates: plan.counts.expired, won: plan.counts.won, hold: plan.counts.hold }),
    },
  });
  return { runId, anonymized, plan };
}

async function mutable(tx: Tx, id: string) {
  const r = await tx.commercialRequest.findUnique({ where: { id }, select: { anonymizedAt: true } });
  if (!r) throw new RetentionError("Solicitud inexistente.");
  if (r.anonymizedAt) throw new RetentionError("La solicitud fue anonimizada y no admite cambios.");
}

/** Registra una gestión comercial efectiva y justificada: amplía el plazo de conservación desde esta fecha. */
export async function recordCommercialActivity(actorUserId: string, id: string, justification: string, now = new Date()) {
  const note = cleanText(justification, 10, "Describe la gestión comercial realizada (mínimo 10 caracteres).");
  await prisma.$transaction(async tx => {
    await assertActor(tx, actorUserId, false);
    await mutable(tx, id);
    await tx.commercialRequest.update({ where: { id }, data: { lastCommercialActivityAt: now } });
    await tx.commercialRequestEvent.create({ data: { requestId: id, kind: "COMMERCIAL_ACTIVITY", actorUserId, note, createdAt: now } });
    await tx.adminAuditLog.create({ data: { actorUserId, action: "COMMERCIAL_REQUEST_ACTIVITY", entityType: "CommercialRequest", entityId: id, metadata: "{}" } });
  });
}

/** Aplica (con motivo) o levanta (reason = null) una excepción justificada de conservación. */
export async function setRetentionHold(actorUserId: string, id: string, reason: string | null, now = new Date()) {
  const text = reason === null ? null : cleanText(reason, 10, "Indica el motivo de la excepción (mínimo 10 caracteres).");
  await prisma.$transaction(async tx => {
    await assertActor(tx, actorUserId, false);
    await mutable(tx, id);
    await tx.commercialRequest.update({ where: { id }, data: { retentionHoldReason: text, retentionHoldAt: text ? now : null } });
    await tx.commercialRequestEvent.create({ data: { requestId: id, kind: text ? "RETENTION_HOLD" : "RETENTION_RELEASE", actorUserId, note: text } });
    await tx.adminAuditLog.create({ data: { actorUserId, action: text ? "COMMERCIAL_REQUEST_HOLD" : "COMMERCIAL_REQUEST_HOLD_RELEASE", entityType: "CommercialRequest", entityId: id, metadata: "{}" } });
  });
}

export const isAnonymized = async (id: string) => !!(await prisma.commercialRequest.findUnique({ where: { id }, select: { anonymizedAt: true } }))?.anonymizedAt;
