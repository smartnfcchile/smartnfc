// SmartNFC Core · P3b — reglas PURAS de la estación de programación y control de calidad NFC.
// Sin base de datos ni red: las usa station.ts (servidor) y se prueban de forma aislada.
//
// Principios (docs/CORE_P3B_PROGRAMMING_STATION.md):
//  - El navegador solo informa lecturas crudas; el servidor clasifica y decide.
//  - La URL autorizada proviene de la identidad registrada (origen congelado del manifiesto + código público), nunca del operador.
//  - Web NFC y el UID no son autenticación criptográfica del producto físico: el UID es evidencia complementaria.
//  - No se conserva el contenido completo de chips ajenos: clasificación, código SmartNFC reconocido y SHA-256.
import { createHash } from "node:crypto";

export const LIMITS = { qrText: 500, records: 8, recordData: 400, recordType: 32, uid: 47, detail: 120, deviceLabel: 60, userAgent: 200, notes: 500, reason: 300 };
export const SESSION_HOURS = 8;
export const ATTEMPT_MINUTES = 10;
export const WRITE_AUTH_SECONDS = 90;
export const MAX_PRE_READ_TRIES = 3;

export class StationInputError extends Error {}

export const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

// ─── Validación de entrada del navegador ─────────────────────────────────────────────────────────────────
export type RawRecord = { recordType: string; data: string };
export type RawReading = { ok: true; uid: string; records: RawRecord[] } | { ok: false; errorName: string };

const REQUEST_ID = /^[A-Za-z0-9-]{8,64}$/;
export function requestId(v: unknown): string {
  if (typeof v !== "string" || !REQUEST_ID.test(v)) throw new StationInputError("Solicitud inválida.");
  return v;
}
export function seqValue(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0 || v > 1000) throw new StationInputError("Solicitud inválida.");
  return v;
}
const ERROR_NAMES = new Set(["AbortError", "NotAllowedError", "NotSupportedError", "NotReadableError", "NetworkError", "ReadError", "TimeoutError", "InvalidStateError", "SyntaxError", "Error"]);
export function errorName(v: unknown): string {
  return typeof v === "string" && ERROR_NAMES.has(v) ? v : "Error";
}

/** Normaliza un UID Web NFC ("04:A1:…") a minúsculas con dos puntos; "" si falta o no tiene forma válida. */
export function normalizeUid(v: unknown): string {
  if (typeof v !== "string") return "";
  const s = v.trim().toLowerCase();
  return /^[0-9a-f]{2}(:[0-9a-f]{2}){3,15}$/.test(s) ? s : "";
}

/** Valida y acota una lectura enviada por el navegador. Nunca confía en estructuras arbitrarias. */
export function parseReading(v: unknown): RawReading {
  if (!v || typeof v !== "object") throw new StationInputError("Lectura inválida.");
  const r = v as Record<string, unknown>;
  if (r.ok === false) return { ok: false, errorName: errorName(r.errorName) };
  if (r.ok !== true || !Array.isArray(r.records) || r.records.length > LIMITS.records) throw new StationInputError("Lectura inválida.");
  const records = r.records.map(x => {
    if (!x || typeof x !== "object") throw new StationInputError("Lectura inválida.");
    const { recordType, data } = x as Record<string, unknown>;
    if (typeof recordType !== "string" || recordType.length > LIMITS.recordType) throw new StationInputError("Lectura inválida.");
    if (typeof data !== "string" || data.length > LIMITS.recordData) throw new StationInputError("Lectura inválida.");
    return { recordType, data };
  });
  return { ok: true, uid: normalizeUid(r.uid), records };
}

export function boundedText(v: unknown, max: number, { required = false } = {}): string | null {
  if (v === null || v === undefined || v === "") { if (required) throw new StationInputError("Falta un dato obligatorio."); return null; }
  if (typeof v !== "string") throw new StationInputError("Dato inválido.");
  const s = v.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (required && !s) throw new StationInputError("Falta un dato obligatorio.");
  return s.slice(0, max) || null;
}

// ─── Identidades y URL ───────────────────────────────────────────────────────────────────────────────────
export const PUBLIC_CODE = /^[A-Za-z0-9]{8,40}$/;
const PET_URL = /^(https?:\/\/[^/?#\s]+)\/pet\/([A-Za-z0-9]{8,40})\?s=(qr|nfc)$/;

export const nfcUrlFor = (origin: string, publicCode: string) => `${origin}/pet/${publicCode}?s=nfc`;
export const qrUrlFor = (origin: string, publicCode: string) => `${origin}/pet/${publicCode}?s=qr`;

export type QrParse =
  | { kind: "PET_QR"; origin: string; code: string }
  | { kind: "PET_NFC"; origin: string; code: string }
  | { kind: "INVALID" };

/** Interpreta el texto de un QR. No resuelve la unidad (eso requiere la base). */
export function parseQr(text: unknown): QrParse {
  if (typeof text !== "string" || !text || text.length > LIMITS.qrText) return { kind: "INVALID" };
  const m = PET_URL.exec(text.trim());
  if (!m) return { kind: "INVALID" };
  return { kind: m[3] === "qr" ? "PET_QR" : "PET_NFC", origin: m[1], code: m[2] };
}

// ─── Clasificación de la lectura previa ──────────────────────────────────────────────────────────────────
export type PreClass = "BLANK" | "EXPECTED" | "OTHER_IDENTITY" | "FOREIGN";
export type ReadSummary = { uid: string; recordCount: number; recordType: string | null; contentSha256: string | null; readCode: string | null };

/** Resumen almacenable de una lectura: sin contenido completo (solo SHA-256 y, si es SmartNFC, el código público). */
export function summarize(reading: Extract<RawReading, { ok: true }>): ReadSummary {
  const real = reading.records.filter(r => r.recordType !== "empty");
  const first = real[0];
  const m = first && (first.recordType === "url" || first.recordType === "absolute-url") ? PET_URL.exec(first.data) : null;
  return {
    uid: reading.uid,
    recordCount: real.length,
    recordType: first?.recordType ?? null,
    contentSha256: first ? sha256Hex(first.data) : null,
    readCode: m ? m[2] : null,
  };
}

export function classifyPreRead(reading: Extract<RawReading, { ok: true }>, expectedUrl: string): PreClass {
  const real = reading.records.filter(r => r.recordType !== "empty");
  if (real.length === 0) return "BLANK";
  if (real.length === 1 && real[0].recordType === "url" && real[0].data === expectedUrl) return "EXPECTED";
  if (real.some(r => (r.recordType === "url" || r.recordType === "absolute-url") && PET_URL.test(r.data))) return "OTHER_IDENTITY";
  return "FOREIGN";
}

// ─── Decisión de la lectura posterior ────────────────────────────────────────────────────────────────────
export type PostDecision = { result: "APPROVED" | "REJECTED" | "REVIEW"; reasons: string[] };

/**
 * Regla de aprobación (la base la vuelve a exigir por trigger):
 * exactamente 1 registro "url" idéntico a la URL autorizada, UID presente en ambas lecturas y coincidente.
 * UID ausente en cualquiera de las lecturas → REVIEW (decisión del propietario para el piloto).
 */
export function decidePost(reading: RawReading, expectedUrl: string, preUid: string | null): PostDecision {
  if (!reading.ok) return { result: "REVIEW", reasons: [`POST_READ_FAILED:${reading.errorName}`] };
  const reasons: string[] = [];
  const real = reading.records.filter(r => r.recordType !== "empty");
  if (real.length !== 1) reasons.push(`RECORD_COUNT:${real.length}`);
  else if (real[0].recordType !== "url") reasons.push("RECORD_TYPE");
  else if (real[0].data !== expectedUrl) reasons.push("URL_MISMATCH");
  if (!preUid || !reading.uid) return { result: reasons.length ? "REJECTED" : "REVIEW", reasons: [...reasons, "UID_MISSING"] };
  if (reading.uid !== preUid) reasons.push("UID_MISMATCH");
  return reasons.length ? { result: "REJECTED", reasons } : { result: "APPROVED", reasons: [] };
}

// ─── Textos para el operador ─────────────────────────────────────────────────────────────────────────────
const REASON_TEXT: Record<string, string> = {
  QR_INVALID: "El QR no es una identidad SmartNFC Pet.",
  QR_IS_NFC_URL: "Se leyó la URL NFC, no el QR impreso.",
  QR_UNKNOWN: "QR desconocido: no corresponde a ninguna unidad registrada.",
  QR_OTHER_BATCH: "El QR pertenece a otro lote.",
  SOURCE_NOT_ELIGIBLE: "La chapita no es elegible (activada, suspendida, repuesta o retirada).",
  NO_SKU: "La unidad no tiene SKU asignado.",
  SKU_DISABLED: "El SKU de la unidad está deshabilitado.",
  NEEDS_REPROCESS_GRANT: "La unidad ya fue procesada: requiere una autorización de reproceso.",
  ALREADY_APPROVED: "Esta unidad ya está aprobada. No hay que hacer nada más con ella: déjala con las terminadas.",
  UNIT_BUSY: "La unidad está en proceso en otro dispositivo.",
  PRE_READ_FAILED: "No se pudo leer el chip antes de escribir.",
  UID_MISSING: "El chip no expuso UID: la unidad pasa a revisión (piloto).",
  CHIP_OF_OTHER_UNIT: "El chip pertenece a otra unidad: bloqueado y enviado a revisión.",
  CHIP_MISMATCH: "El chip no es el registrado para esta unidad: bloqueado y enviado a revisión.",
  OTHER_IDENTITY: "El chip contiene otra identidad SmartNFC: bloqueado y enviado a revisión.",
  FOREIGN_CONTENT: "El chip tiene contenido ajeno: bloqueado y enviado a revisión.",
  VERIFY_CHIP_BLANK: "Verificación: el chip está vacío.",
  UID_RESERVED_ELSEWHERE: "Ese UID acaba de reservarse para otra unidad: bloqueado y enviado a revisión.",
  WRITE_FAILED: "La escritura falló: el chip puede haber cambiado. Unidad en revisión.",
  WRITE_REPORT_LATE: "La confirmación de escritura llegó tarde: unidad en revisión.",
  CANCELLED_AFTER_WRITE_AUTH: "Cancelado después de autorizar la escritura: unidad en revisión.",
  INTERRUPTED_AFTER_WRITE_AUTH: "Interrumpido después de autorizar la escritura: unidad en revisión.",
  INTERRUPTED: "Operación interrumpida.",
  CANCELLED: "Operación cancelada.",
  URL_MISMATCH: "La URL leída no es la autorizada.",
  RECORD_TYPE: "El registro leído no es una URL.",
  UID_MISMATCH: "Se verificó un chip distinto al programado.",
};
export function reasonText(code: string): string {
  const [k, v] = code.split(":");
  if (k === "RECORD_COUNT") return `El chip tiene ${v} registros (se espera exactamente 1).`;
  if (k === "POST_READ_FAILED") return `No se pudo leer el chip en la verificación (${v}).`;
  if (k === "PRE_READ_ERROR") return `Error al leer el chip (${v}).`;
  return REASON_TEXT[k] ?? code;
}

// ─── Indicadores (desde datos reales) ────────────────────────────────────────────────────────────────────
export type AttemptRow = { result: string | null; kind: string; startedAt: Date; closedAt: Date | null; simulated: boolean; skuCode: string | null; sessionId: string; reachedPostRead: boolean; reasons?: string[] };
/** Escaneo repetido de una unidad ya aprobada: queda auditado, pero no es una incidencia de riesgo. */
export const isDuplicateScan = (r: { result: string | null; reasons?: string[] }) => r.result === "BLOCKED_PRE_WRITE" && !!r.reasons?.includes("ALREADY_APPROVED");

export function computeMetrics(rows: AttemptRow[]) {
  const real = rows.filter(r => !r.simulated && r.closedAt);
  const by = (res: string) => real.filter(r => r.result === res).length;
  const approved = real.filter(r => r.result === "APPROVED");
  const durations = approved.map(r => r.closedAt!.getTime() - r.startedAt.getTime()).sort((a, b) => a - b);
  const median = durations.length ? durations[Math.floor((durations.length - 1) / 2)] : null;
  const verified = real.filter(r => r.reachedPostRead);
  // Unidades aprobadas por hora: por sesión, desde el inicio del primer intento hasta el cierre del último.
  const bySession = new Map<string, AttemptRow[]>();
  for (const r of real) bySession.set(r.sessionId, [...(bySession.get(r.sessionId) ?? []), r]);
  let approvedInSessions = 0, hours = 0;
  for (const rs of bySession.values()) {
    const a = rs.filter(r => r.result === "APPROVED").length;
    if (!a) continue;
    const span = Math.max(...rs.map(r => r.closedAt!.getTime())) - Math.min(...rs.map(r => r.startedAt.getTime()));
    approvedInSessions += a; hours += span / 3_600_000;
  }
  const perSku = new Map<string, { approved: number; rejected: number; blocked: number; review: number }>();
  for (const r of real) {
    const k = r.skuCode ?? "—"; const v = perSku.get(k) ?? { approved: 0, rejected: 0, blocked: 0, review: 0 };
    if (r.result === "APPROVED") v.approved++; else if (r.result === "REJECTED") v.rejected++;
    else if (r.result === "BLOCKED_PRE_WRITE" && !isDuplicateScan(r)) v.blocked++; else if (r.result === "REVIEW") v.review++;
    perSku.set(k, v);
  }
  return {
    attempts: real.length,
    approved: by("APPROVED"),
    qualityRejected: by("REJECTED"),
    preventiveBlocks: real.filter(r => r.result === "BLOCKED_PRE_WRITE" && !isDuplicateScan(r)).length,
    duplicateScans: real.filter(isDuplicateScan).length,
    review: by("REVIEW"),
    cancelled: by("CANCELLED"),
    interrupted: by("INTERRUPTED"),
    reprocessAttempts: real.filter(r => r.kind !== "STANDARD").length,
    /** Rechazo de calidad: solo sobre intentos que llegaron a la lectura de verificación (no cuenta bloqueos ni cancelaciones). */
    qualityRejectionRate: verified.length ? by("REJECTED") / verified.length : null,
    reprocessRate: real.length ? real.filter(r => r.kind !== "STANDARD").length / real.length : null,
    medianApprovedMs: median,
    approvedPerHour: hours > 0 ? approvedInSessions / hours : null,
    perSku: [...perSku.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([sku, v]) => ({ sku, ...v })),
  };
}

// ─── Exportación CSV segura ──────────────────────────────────────────────────────────────────────────────
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
