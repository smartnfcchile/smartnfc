"use server";

// SmartNFC Core · P3b — acciones de la estación de programación y control de calidad NFC.
// Cada acción revalida SUPERADMIN contra la base (requireSuperAdmin) y valida/acota la entrada del navegador.
// Las decisiones (identidad, URL autorizada, aprobación) se toman en lib/production/station.ts, nunca en el cliente.
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "../../../lib/permissions";
import { ProductionError } from "../../../lib/production/identity";
import * as station from "../../../lib/production/station";
import { LIMITS, StationInputError, boundedText, errorName, parseReading, requestId, seqValue } from "../../../lib/production/station-rules";

type Fail = { ok: false; error: string };
async function guarded<T>(fn: (actorId: string) => Promise<T>): Promise<({ ok: true } & T) | Fail> {
  let actorId: string;
  try { actorId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  try { return { ok: true, ...(await fn(actorId)) }; } catch (e) {
    if (e instanceof ProductionError || e instanceof StationInputError) return { ok: false, error: e.message };
    console.error("[superadmin-station] error interno", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: "No se pudo completar la operación." };
  }
}
const id = (v: unknown) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new StationInputError("Solicitud inválida."); return v; };
const ctxOf = (s: unknown, a: unknown, r: unknown, q: unknown, actorUserId: string) => ({ sessionId: id(s), attemptId: id(a), requestId: requestId(r), seq: seqValue(q), actorUserId });

export async function recordReceptionAction(batchId: string, receivedQuantity: number, notes: string | null) {
  return guarded(async actorUserId => {
    const r = await station.recordReception({ batchId: id(batchId), receivedQuantity: Number(receivedQuantity), notes: boundedText(notes, LIMITS.notes), actorUserId });
    revalidatePath(`/superadmin/produccion/lotes/${batchId}`);
    return r;
  });
}

export async function stationOverviewAction(batchId: string) {
  return guarded(async () => ({ overview: await station.getStationOverview(id(batchId)) }));
}

export async function openSessionAction(batchId: string, method: "WEB_NFC" | "SIMULATED", deviceLabel: string, userAgent: string | null) {
  return guarded(async actorUserId => {
    if (method !== "WEB_NFC" && method !== "SIMULATED") throw new StationInputError("Método inválido.");
    return station.openSession({ batchId: id(batchId), method, deviceLabel: boundedText(deviceLabel, LIMITS.deviceLabel, { required: true })!,
      userAgent: boundedText(userAgent, LIMITS.userAgent), actorUserId });
  });
}

export async function closeSessionAction(sessionId: string) {
  return guarded(actorUserId => station.closeSession(id(sessionId), actorUserId));
}

export async function sessionStateAction(sessionId: string) {
  return guarded(async actorUserId => ({ state: await station.sessionState(id(sessionId), actorUserId) }));
}

export async function scanQrAction(sessionId: string, qrText: string, reqId: string) {
  return guarded(async actorUserId => ({ step: await station.scanQr({ sessionId: id(sessionId), qrText: boundedText(qrText, LIMITS.qrText, { required: true })!,
    requestId: requestId(reqId), actorUserId }) }));
}

export async function preReadAction(sessionId: string, attemptId: string, reqId: string, seq: number, reading: unknown) {
  return guarded(async actorUserId => ({ step: await station.submitPreRead({ ...ctxOf(sessionId, attemptId, reqId, seq, actorUserId), reading: parseReading(reading) }) }));
}

export async function authorizeWriteAction(sessionId: string, attemptId: string, reqId: string, seq: number) {
  return guarded(async actorUserId => ({ step: await station.authorizeWrite(ctxOf(sessionId, attemptId, reqId, seq, actorUserId)) }));
}

export async function reportWriteAction(sessionId: string, attemptId: string, reqId: string, seq: number, ok: boolean, errName: string | null) {
  return guarded(async actorUserId => ({ step: await station.reportWrite({ ...ctxOf(sessionId, attemptId, reqId, seq, actorUserId), ok: ok === true, errorName: errorName(errName) }) }));
}

export async function confirmRemovalAction(sessionId: string, attemptId: string, reqId: string, seq: number) {
  return guarded(async actorUserId => ({ step: await station.confirmRemoval(ctxOf(sessionId, attemptId, reqId, seq, actorUserId)) }));
}

export async function postReadAction(sessionId: string, attemptId: string, reqId: string, seq: number, reading: unknown) {
  return guarded(async actorUserId => ({ step: await station.submitPostRead({ ...ctxOf(sessionId, attemptId, reqId, seq, actorUserId), reading: parseReading(reading) }) }));
}

export async function cancelAttemptAction(sessionId: string, attemptId: string, reqId: string, seq: number) {
  return guarded(async actorUserId => ({ step: await station.cancelAttempt(ctxOf(sessionId, attemptId, reqId, seq, actorUserId)) }));
}

export async function grantReprocessAction(batchId: string, serial: number, kind: "REPROCESS_VERIFY" | "REPROCESS_REWRITE", reason: string) {
  return guarded(async actorUserId => {
    if (kind !== "REPROCESS_VERIFY" && kind !== "REPROCESS_REWRITE") throw new StationInputError("Tipo de reproceso inválido.");
    if (!Number.isInteger(serial) || serial < 1 || serial > 1_000_000) throw new StationInputError("Número de fabricación inválido.");
    return station.grantReprocess({ batchId: id(batchId), serial, kind, reason: boundedText(reason, LIMITS.reason, { required: true })!, actorUserId });
  });
}

export async function exportQcHistoryAction(batchId: string) {
  return guarded(async () => station.exportQcHistoryCsv(id(batchId)));
}
