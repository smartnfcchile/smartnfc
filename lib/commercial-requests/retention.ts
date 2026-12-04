// B2.2 · Reglas puras de conservación del registro comercial (sin red ni base de datos).
// Política aprobada por la dirección comercial (sujeta a revisión jurídica): las solicitudes sin contratación se conservan
// seis meses calendario desde la última gestión comercial efectiva y justificada; luego se anonimizan.
// - No se usa updatedAt: ver la ficha, asignar, escribir observaciones o pasar a «En revisión» no amplía el plazo.
// - Amplía el plazo SOLO el registro explícito de una gestión comercial efectiva con justificación (B2.3: un cambio de
//   estado por sí solo, incluido Contactada o Cotización enviada, no lo amplía).
// - Ganadas: fuera de esta regla (obligaciones legales, tributarias y contractuales). Archivadas y perdidas: sí aplica.
// - Excepción justificada (obligación legal o controversia): no se anonimiza mientras esté vigente.
// Los meses se cuentan en calendario UTC; si el día no existe en el mes de destino se usa el último día de ese mes.
import type { RequestStatus } from "./rules";

export const RETENTION_MONTHS = 6;
export const RETENTION_CONFIRM_TEXT = "ANONIMIZAR";
export const RETENTION_SYSTEM_ACTOR = "system:commercial-retention";
export const ANONYMIZED_NAME = "[anonimizado]";

export function addCalendarMonthsUtc(d: Date, months: number): Date {
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return first;
}

export type RetentionFacts = {
  status: RequestStatus; createdAt: Date; lastCommercialActivityAt: Date | null;
  retentionHoldReason: string | null; anonymizedAt: Date | null;
};
export type RetentionClass = "ANONYMIZED" | "WON" | "HOLD" | "EXPIRED" | "RETAINED";

export const lastCommercialActivity = (r: Pick<RetentionFacts, "createdAt" | "lastCommercialActivityAt">) =>
  r.lastCommercialActivityAt && r.lastCommercialActivityAt > r.createdAt ? r.lastCommercialActivityAt : r.createdAt;
export const retentionExpiry = (r: Pick<RetentionFacts, "createdAt" | "lastCommercialActivityAt">) =>
  addCalendarMonthsUtc(lastCommercialActivity(r), RETENTION_MONTHS);

export function classifyRetention(r: RetentionFacts, now: Date): RetentionClass {
  if (r.anonymizedAt) return "ANONYMIZED";
  if (r.status === "WON") return "WON";
  if (r.retentionHoldReason) return "HOLD";
  return retentionExpiry(r).getTime() <= now.getTime() ? "EXPIRED" : "RETAINED";
}

/** Límite conservador para consultar candidatos: seis meses calendario nunca suman menos de 178 días. */
export const candidateCutoff = (now: Date) => new Date(now.getTime() - 170 * 24 * 60 * 60 * 1000);
