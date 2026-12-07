// D1 · Despacho y total definitivo de pedidos públicos. Módulo puro (sin base de datos): configuración, enlace privado de
// revisión, estado del total y bloqueos de cobro. Lo usa el servicio (lib/orders/delivery-service.ts), la página pública
// del pedido y la futura pasarela de pago (C3b), que DEBE consultar chargeBlockers antes de cobrar.
import { createHmac, timingSafeEqual } from "node:crypto";
import { ONLINE_CHECKOUT_ENABLED } from "../commercial/catalog";
import { DELIVERY_LABELS, DELIVERY_OPTIONS, communeKey, type DeliveryMode, type DeliveryOption } from "../../content/commerce/delivery";

// ---------- Configuración (Superadmin) ----------
export type DeliverySettings = {
  pickupEnabled: boolean; pickupAddress: string | null; pickupHours: string | null;
  localEnabled: boolean; localCostClp: number | null; localCommunes: string[]; localLeadTime: string | null;
  nationalEnabled: boolean; quoteValidityDays: number;
};
export const DEFAULT_QUOTE_VALIDITY_DAYS = 7;
export const DELIVERY_LIMITS = { address: 160, hours: 120, leadTime: 80, commune: 60, communes: 100, costMax: 1_000_000, validityMin: 1, validityMax: 60, carrier: 80 } as const;

/** Opciones de entrega desde la configuración. Sin fila: valores por defecto del código (retiro y local deshabilitados). */
export function deliveryOptionsFrom(s: DeliverySettings | null): Readonly<Record<DeliveryMode, DeliveryOption>> {
  if (!s) return DELIVERY_OPTIONS;
  return {
    // Retiro: gratis, solo con dirección y horario configurados.
    pickup: { ...DELIVERY_OPTIONS.pickup, enabled: s.pickupEnabled && !!s.pickupAddress && !!s.pickupHours, costClp: 0, location: s.pickupAddress, hours: s.pickupHours },
    // Local: tarifa fija, solo con tarifa y al menos una comuna.
    local: { ...DELIVERY_OPTIONS.local, enabled: s.localEnabled && s.localCostClp !== null && s.localCommunes.length > 0, costClp: s.localCostClp, communes: s.localCommunes, leadTime: s.localLeadTime, coverage: s.localCommunes.join(", ") || null },
    // Nacional: cotizado por SmartNFC después del pedido (costo null hasta asignarlo).
    shipping: { ...DELIVERY_OPTIONS.shipping, enabled: s.nationalEnabled, costClp: null },
  };
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
/** Valida lo enviado desde Superadmin. Nunca completa valores: una modalidad incompleta no se puede habilitar. */
export function cleanDeliverySettings(raw: Record<string, unknown>): { ok: true; value: DeliverySettings } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const on = (k: string) => raw[k] === true || raw[k] === "on" || raw[k] === "1";
  const intOrNull = (k: string, min: number, max: number) => {
    const v = typeof raw[k] === "string" ? (raw[k] as string).trim() : raw[k];
    if (v === "" || v === null || v === undefined) return null;
    const n = typeof v === "number" ? v : Number(v);
    if (!Number.isInteger(n) || n < min || n > max) { errors.push(`Valor fuera de rango (${min}–${max}).`); return null; }
    return n;
  };
  const communesRaw = Array.isArray(raw.localCommunes) ? raw.localCommunes.join("\n") : typeof raw.localCommunes === "string" ? raw.localCommunes : "";
  const seen = new Set<string>();
  const localCommunes = communesRaw.split(/[\n,;]/).map(c => text(c, DELIVERY_LIMITS.commune)).filter(c => c && !seen.has(communeKey(c)) && seen.add(communeKey(c)));
  if (localCommunes.length > DELIVERY_LIMITS.communes) errors.push(`Máximo ${DELIVERY_LIMITS.communes} comunas.`);
  const value: DeliverySettings = {
    pickupEnabled: on("pickupEnabled"), pickupAddress: text(raw.pickupAddress, DELIVERY_LIMITS.address) || null, pickupHours: text(raw.pickupHours, DELIVERY_LIMITS.hours) || null,
    localEnabled: on("localEnabled"), localCostClp: intOrNull("localCostClp", 0, DELIVERY_LIMITS.costMax), localCommunes: localCommunes.slice(0, DELIVERY_LIMITS.communes), localLeadTime: text(raw.localLeadTime, DELIVERY_LIMITS.leadTime) || null,
    nationalEnabled: on("nationalEnabled"),
    quoteValidityDays: intOrNull("quoteValidityDays", DELIVERY_LIMITS.validityMin, DELIVERY_LIMITS.validityMax) ?? DEFAULT_QUOTE_VALIDITY_DAYS,
  };
  if (value.pickupEnabled && (!value.pickupAddress || !value.pickupHours)) errors.push("Para habilitar el retiro presencial indica dirección y horario.");
  if (value.localEnabled && (value.localCostClp === null || !value.localCommunes.length)) errors.push("Para habilitar el despacho local indica la tarifa y al menos una comuna.");
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

// ---------- Enlace privado de revisión ----------
/** Secreto del enlace: ORDER_LINK_SECRET o, en su defecto, NEXTAUTH_SECRET. Sin secreto no hay enlaces (falla cerrado). */
function linkSecret(env: NodeJS.ProcessEnv = process.env) {
  const s = env.ORDER_LINK_SECRET || env.NEXTAUTH_SECRET;
  if (!s || s.length < 8) throw new Error("Falta el secreto de enlaces de pedidos.");
  return s;
}
/** ¿Hay secreto para los enlaces privados? Sin él no hay enlace, el cliente no puede aceptar y el cobro queda bloqueado. */
export function linkSecretConfigured(env: NodeJS.ProcessEnv = process.env) {
  try { linkSecret(env); return true; } catch { return false; }
}
/** Token derivado del pedido y su nonce: la base guarda solo el nonce; regenerar el nonce invalida el enlace anterior. */
export const reviewToken = (orderId: string, nonce: string, env?: NodeJS.ProcessEnv) => createHmac("sha256", linkSecret(env)).update(`order-review:${orderId}:${nonce}`).digest("base64url");
export function checkReviewToken(o: { id: string; reviewNonce: string | null; reviewExpiresAt: Date | null }, token: unknown, now = new Date(), env?: NodeJS.ProcessEnv): "ok" | "invalid" | "expired" {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token) || !o.reviewNonce || !linkSecretConfigured(env)) return "invalid";
  const a = Buffer.from(reviewToken(o.id, o.reviewNonce, env)), b = Buffer.from(token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return "invalid";
  return o.reviewExpiresAt && o.reviewExpiresAt > now ? "ok" : "expired";
}
export const reviewPath = (number: string, token: string) => `/pedido/${encodeURIComponent(number)}?t=${token}`;

// ---------- Total y cobro ----------
export type TotalState = {
  status: string; paymentStatus: string; deliveryMode: string; fictitious: boolean;
  totalClp: number | null; totalVersion: number; totalAcceptedClp: number | null; totalAcceptedVersion: number | null; quoteExpiresAt: Date | null;
};
export const deliveryLabel = (mode: string) => DELIVERY_LABELS[mode as DeliveryMode] ?? mode;
/** El total está aceptado solo si el cliente aceptó EXACTAMENTE la versión y el monto vigentes. */
export const totalAccepted = (o: TotalState) => o.totalClp !== null && o.totalAcceptedVersion === o.totalVersion && o.totalAcceptedClp === o.totalClp;
export const quoteExpired = (o: TotalState, now = new Date()) => o.deliveryMode === "shipping" && !!o.quoteExpiresAt && o.quoteExpiresAt <= now;

/** Estado del total para el cliente y Superadmin. */
export function totalStage(o: TotalState, now = new Date()): "closed" | "paid" | "awaiting_quote" | "expired" | "to_accept" | "accepted" {
  if (o.status === "CANCELLED") return "closed";
  if (o.paymentStatus === "PAID" || o.paymentStatus === "REFUNDED") return "paid";
  if (o.totalClp === null) return "awaiting_quote";
  if (quoteExpired(o, now)) return "expired";
  return totalAccepted(o) ? "accepted" : "to_accept";
}

/**
 * Motivos que impiden COBRAR un pedido. Vacío = la pasarela puede cobrar `totalClp`. Fuente única para la futura
 * integración de pagos (C3b): nunca cobrar un total indefinido, no aceptado, vencido o distinto del aceptado.
 */
export function chargeBlockers(o: TotalState, now = new Date(), opts: { paymentsEnabled?: boolean; env?: NodeJS.ProcessEnv } = {}): string[] {
  const out: string[] = [];
  if (!(opts.paymentsEnabled ?? ONLINE_CHECKOUT_ENABLED)) out.push("La pasarela de pago no está habilitada.");
  if (!linkSecretConfigured(opts.env)) out.push("Falta el secreto de enlaces privados: el cliente no puede revisar ni aceptar el total.");
  if (o.fictitious) out.push("Pedido con datos ficticios: no se cobra.");
  if (o.status === "CANCELLED") out.push("El pedido está cancelado.");
  if (o.paymentStatus !== "PENDING") out.push("El pago ya fue registrado.");
  if (o.totalClp === null) out.push(o.deliveryMode === "shipping" ? "Total indefinido: falta cotizar el despacho." : "Total indefinido.");
  else {
    if (quoteExpired(o, now)) out.push("La cotización del despacho venció: hay que cotizar de nuevo.");
    if (o.totalAcceptedVersion !== o.totalVersion || o.totalAcceptedClp === null) out.push("El cliente no ha aceptado el total vigente.");
    else if (o.totalAcceptedClp !== o.totalClp) out.push("El total aceptado no coincide con el total vigente.");
  }
  return out;
}
