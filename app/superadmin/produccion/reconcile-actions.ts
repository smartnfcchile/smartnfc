"use server";

// SmartNFC Core · P3c — acciones de la estación de conciliación (chapita + chip aprobado + tarjeta de activación).
// Cada acción revalida SUPERADMIN contra la base y acota la entrada del navegador. Las decisiones se toman en
// lib/production/reconcile.ts. Nunca se recibe un código privado: el manifiesto de tarjetas solo trae SHA-256.
// Las sesiones de producción son las mismas de la estación de programación (station-actions).
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "../../../lib/permissions";
import { MAX_CARD_MANIFEST_BYTES } from "../../../lib/production/activation-card";
import { ProductionError } from "../../../lib/production/identity";
import * as rc from "../../../lib/production/reconcile";
import { LIMITS, StationInputError, boundedText, parseReading, requestId, seqValue } from "../../../lib/production/station-rules";

type Fail = { ok: false; error: string };
async function guarded<T>(fn: (actorId: string) => Promise<T>): Promise<({ ok: true } & T) | Fail> {
  let actorId: string;
  try { actorId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  try { return { ok: true, ...(await fn(actorId)) }; } catch (e) {
    if (e instanceof ProductionError || e instanceof StationInputError) return { ok: false, error: e.message };
    console.error("[superadmin-reconcile] error interno", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: "No se pudo completar la operación." };
  }
}
const id = (v: unknown) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new StationInputError("Solicitud inválida."); return v; };
const ctxOf = (s: unknown, a: unknown, r: unknown, q: unknown, actorUserId: string) => ({ sessionId: id(s), attemptId: id(a), requestId: requestId(r), seq: seqValue(q), actorUserId });
const sha = (v: unknown) => { if (typeof v !== "string" || !/^\s*[0-9a-fA-F]{64}\s*$/.test(v)) throw new StationInputError("Huella SHA-256 inválida."); return v.trim().toLowerCase(); };

export async function importCardManifestAction(batchId: string, manifestText: string, approvedSha256: string, reason: string | null,
  destructionConfirmed = false, destructionWitness: string | null = null) {
  return guarded(async actorUserId => {
    if (typeof manifestText !== "string" || manifestText.length > MAX_CARD_MANIFEST_BYTES) throw new StationInputError("Manifiesto inválido o demasiado grande.");
    const r = await rc.importCardManifest({ batchId: id(batchId), manifestText, approvedSha256: sha(approvedSha256), reason: boundedText(reason, LIMITS.reason), actorUserId,
      destructionConfirmed: destructionConfirmed === true, destructionWitness: boundedText(destructionWitness, 120) });
    revalidatePath(`/superadmin/produccion/lotes/${batchId}`);
    return r;
  });
}

export async function reconcileOverviewAction(batchId: string) {
  return guarded(async () => ({ overview: await rc.getReconcileOverview(id(batchId)) }));
}

export async function reconcileStateAction(sessionId: string) {
  return guarded(async actorUserId => ({ state: await rc.reconcileState(id(sessionId), actorUserId) }));
}

export async function reconcileScanQrAction(sessionId: string, qrText: string, reqId: string) {
  return guarded(async actorUserId => ({ step: await rc.reconcileScanQr({ sessionId: id(sessionId), qrText: boundedText(qrText, LIMITS.qrText, { required: true })!,
    requestId: requestId(reqId), actorUserId }) }));
}

export async function reconcileReadNfcAction(sessionId: string, attemptId: string, reqId: string, seq: number, reading: unknown) {
  return guarded(async actorUserId => ({ step: await rc.reconcileReadNfc({ ...ctxOf(sessionId, attemptId, reqId, seq, actorUserId), reading: parseReading(reading) }) }));
}

export async function reconcileScanCardAction(sessionId: string, attemptId: string, reqId: string, seq: number, cardText: string) {
  return guarded(async actorUserId => ({ step: await rc.reconcileScanCard({ ...ctxOf(sessionId, attemptId, reqId, seq, actorUserId), cardText: boundedText(cardText, 200, { required: true })! }) }));
}

export async function reconcileCancelAction(sessionId: string, attemptId: string, reqId: string, seq: number) {
  return guarded(async actorUserId => ({ step: await rc.reconcileCancel(ctxOf(sessionId, attemptId, reqId, seq, actorUserId)) }));
}

export async function grantReconcileAction(batchId: string, serial: number, reason: string) {
  return guarded(async actorUserId => {
    if (!Number.isInteger(serial) || serial < 1 || serial > 1_000_000) throw new StationInputError("Número de fabricación inválido.");
    return rc.grantReconcileRetry({ batchId: id(batchId), serial, reason: boundedText(reason, LIMITS.reason, { required: true })!, actorUserId });
  });
}

const serialOf = (serial: unknown) => { if (!Number.isInteger(serial) || (serial as number) < 1 || (serial as number) > 1_000_000) throw new StationInputError("Número de fabricación inválido."); return serial as number; };

export async function reportLostCardAction(batchId: string, serial: number, reason: string) {
  return guarded(async actorUserId => rc.reportLostCard({ batchId: id(batchId), serial: serialOf(serial), reason: boundedText(reason, LIMITS.reason, { required: true })!, actorUserId }));
}

export async function releaseQuarantineAction(batchId: string, serial: number, reason: string, recoveredAndDestroyed: boolean) {
  return guarded(async actorUserId => rc.releaseCardQuarantine({ batchId: id(batchId), serial: serialOf(serial), reason: boundedText(reason, LIMITS.reason, { required: true })!,
    recoveredAndDestroyed: recoveredAndDestroyed === true, actorUserId }));
}

export async function exportReconcileAction(batchId: string) {
  return guarded(async () => rc.exportReconcileCsv(id(batchId)));
}
