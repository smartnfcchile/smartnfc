// D1 · Despacho y total definitivo (Prisma). Solo servidor.
// - Configuración de entrega en una fila (CommerceDeliverySetting, id "default"); lo no configurado queda deshabilitado.
// - Cotización del despacho nacional por SUPERADMIN: fija costo y transportista, recalcula el total, incrementa
//   totalVersion (invalida cualquier aceptación anterior) y fija la vigencia. Prohibido tras un pago registrado.
// - Aceptación del total por el cliente con un enlace privado y temporal (token HMAC derivado de un nonce): exige la
//   versión y el monto que el cliente vio (concurrencia) y es idempotente. No se envían correos ni mensajes.
// - Todo cambio deja historial (PublicOrderEvent) y auditoría administrativa sin datos personales.
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { StaleOrderError } from "./service";
import { DEFAULT_QUOTE_VALIDITY_DAYS, DELIVERY_LIMITS, checkReviewToken, deliveryOptionsFrom, linkSecretConfigured, reviewPath, reviewToken, totalAccepted, totalStage, type DeliverySettings } from "./delivery";

const SETTINGS_ID = "default";
const DAY = 86400_000;
export const newNonce = () => randomBytes(18).toString("base64url");

export async function getDeliverySettings(): Promise<DeliverySettings | null> {
  const r = await prisma.commerceDeliverySetting.findUnique({ where: { id: SETTINGS_ID } });
  return r ? { pickupEnabled: r.pickupEnabled, pickupAddress: r.pickupAddress, pickupHours: r.pickupHours, localEnabled: r.localEnabled, localCostClp: r.localCostClp, localCommunes: r.localCommunes, localLeadTime: r.localLeadTime, nationalEnabled: r.nationalEnabled, quoteValidityDays: r.quoteValidityDays } : null;
}
/** Opciones vigentes para el carrito y los pedidos. */
export const loadDeliveryOptions = async () => deliveryOptionsFrom(await getDeliverySettings());
export const quoteValidityDays = async () => (await getDeliverySettings())?.quoteValidityDays ?? DEFAULT_QUOTE_VALIDITY_DAYS;

export async function saveDeliverySettings(actorUserId: string, value: DeliverySettings) {
  await prisma.$transaction(async tx => {
    await tx.commerceDeliverySetting.upsert({ where: { id: SETTINGS_ID }, create: { id: SETTINGS_ID, ...value, updatedById: actorUserId }, update: { ...value, updatedById: actorUserId } });
    await tx.adminAuditLog.create({ data: { actorUserId, action: "COMMERCE_DELIVERY_SETTINGS", entityType: "CommerceDeliverySetting", entityId: SETTINGS_ID,
      metadata: JSON.stringify({ pickup: value.pickupEnabled, local: value.localEnabled, localCostClp: value.localCostClp, communes: value.localCommunes.length, national: value.nationalEnabled, validityDays: value.quoteValidityDays }) } });
  });
}

const audit = (tx: Prisma.TransactionClient, actorUserId: string, action: string, id: string, metadata: Record<string, unknown>) =>
  tx.adminAuditLog.create({ data: { actorUserId, action, entityType: "PublicOrder", entityId: id, metadata: JSON.stringify(metadata) } });

/**
 * SUPERADMIN · Cotiza el despacho nacional: costo (IVA incluido) y transportista. Recalcula el total, invalida la
 * aceptación anterior (nueva versión), fija la vigencia y renueva el plazo del enlace privado. `expectedVersion` evita
 * pisar un cambio concurrente.
 */
export async function setShippingQuote(actorUserId: string, id: string, input: { costClp: number; carrier: string | null; expectedVersion: number }, now = new Date()) {
  if (!Number.isInteger(input.costClp) || input.costClp < 0 || input.costClp > DELIVERY_LIMITS.costMax) throw new Error("Costo de despacho no válido.");
  const carrier = input.carrier?.replace(/\s+/g, " ").trim().slice(0, DELIVERY_LIMITS.carrier) || null;
  const o = await prisma.publicOrder.findUnique({ where: { id }, select: { number: true, status: true, paymentStatus: true, deliveryMode: true, productsSubtotalClp: true, shippingCostClp: true, totalVersion: true, reviewNonce: true } });
  if (!o) throw new Error("Pedido inexistente.");
  if (o.deliveryMode !== "shipping") throw new Error("Solo el despacho nacional se cotiza manualmente.");
  if (o.status === "CANCELLED" || o.status === "COMPLETED") throw new Error("El pedido ya no admite cambios del total.");
  if (o.paymentStatus !== "PENDING") throw new Error("El pago ya fue registrado: el total no se puede modificar.");
  const days = await quoteValidityDays();
  const expires = new Date(now.getTime() + days * DAY);
  await prisma.$transaction(async tx => {
    const { count } = await tx.publicOrder.updateMany({
      where: { id, totalVersion: input.expectedVersion, paymentStatus: "PENDING", status: { in: ["RECEIVED", "CONFIRMED"] } },
      data: {
        shippingCostClp: input.costClp, totalClp: o.productsSubtotalClp + input.costClp, deliveryCarrier: carrier,
        shippingQuotedAt: now, shippingQuotedById: actorUserId, quoteExpiresAt: expires,
        totalVersion: { increment: 1 }, totalAcceptedClp: null, totalAcceptedVersion: null, totalAcceptedAt: null,
        reviewNonce: o.reviewNonce ?? newNonce(), reviewExpiresAt: expires,
      },
    });
    if (count !== 1) throw new StaleOrderError("El total cambió mientras lo editabas. Recarga e intenta de nuevo.");
    await tx.publicOrderEvent.create({ data: { orderId: id, kind: "SHIPPING_QUOTE", field: "shippingCostClp", fromValue: o.shippingCostClp === null ? null : String(o.shippingCostClp), toValue: String(input.costClp), actorUserId, note: carrier ? `Transportista: ${carrier}` : null } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_SHIPPING_QUOTE", id, { number: o.number, costClp: input.costClp, version: input.expectedVersion + 1, validityDays: days });
  });
}

/** SUPERADMIN · Transportista del pedido (no cambia el total). */
export async function setCarrier(actorUserId: string, id: string, carrierRaw: string | null) {
  const carrier = carrierRaw?.replace(/\s+/g, " ").trim().slice(0, DELIVERY_LIMITS.carrier) || null;
  const o = await prisma.publicOrder.findUnique({ where: { id }, select: { number: true, deliveryCarrier: true, status: true } });
  if (!o) throw new Error("Pedido inexistente.");
  if (o.status === "CANCELLED") throw new Error("El pedido está cancelado.");
  await prisma.$transaction(async tx => {
    await tx.publicOrder.update({ where: { id }, data: { deliveryCarrier: carrier } });
    await tx.publicOrderEvent.create({ data: { orderId: id, kind: "CARRIER", field: "deliveryCarrier", fromValue: o.deliveryCarrier, toValue: carrier, actorUserId } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_CARRIER", id, { number: o.number });
  });
}

/** SUPERADMIN · Regenera el enlace privado (invalida el anterior). Vigencia: la de la cotización o la configurada. */
export async function regenerateReviewLink(actorUserId: string, id: string, now = new Date()) {
  const o = await prisma.publicOrder.findUnique({ where: { id }, select: { number: true, status: true, quoteExpiresAt: true, deliveryMode: true } });
  if (!o) throw new Error("Pedido inexistente.");
  if (o.status === "CANCELLED") throw new Error("El pedido está cancelado.");
  const until = o.deliveryMode === "shipping" && o.quoteExpiresAt && o.quoteExpiresAt > now ? o.quoteExpiresAt : new Date(now.getTime() + (await quoteValidityDays()) * DAY);
  await prisma.$transaction(async tx => {
    await tx.publicOrder.update({ where: { id }, data: { reviewNonce: newNonce(), reviewExpiresAt: until } });
    await tx.publicOrderEvent.create({ data: { orderId: id, kind: "REVIEW_LINK", field: "reviewNonce", toValue: "regenerado", actorUserId } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_REVIEW_LINK", id, { number: o.number });
  });
}

/** Enlace privado vigente (para mostrarlo en Superadmin o en la confirmación). null si no hay enlace. */
export function reviewLinkOf(o: { id: string; number: string; reviewNonce: string | null; reviewExpiresAt: Date | null }) {
  // D1 · Sin secreto configurado no hay enlace (falla cerrado); Superadmin muestra un aviso y el cobro queda bloqueado.
  if (!o.reviewNonce || !linkSecretConfigured()) return null;
  return { path: reviewPath(o.number, reviewToken(o.id, o.reviewNonce)), expiresAt: o.reviewExpiresAt };
}

const REVIEW_SELECT = {
  id: true, number: true, status: true, paymentStatus: true, deliveryMode: true, deliveryDetails: true, deliveryCarrier: true, fictitious: true,
  productsSubtotalClp: true, discountClp: true, shippingCostClp: true, totalClp: true, totalVersion: true, totalAcceptedClp: true, totalAcceptedVersion: true, totalAcceptedAt: true,
  quoteExpiresAt: true, reviewNonce: true, reviewExpiresAt: true, createdAt: true,
  lines: { orderBy: { position: "asc" as const }, select: { productId: true, quantity: true, subtotalClp: true } },
} satisfies Prisma.PublicOrderSelect;
export type ReviewOrder = Prisma.PublicOrderGetPayload<{ select: typeof REVIEW_SELECT }>;

/** Pedido para el enlace privado. Mismo resultado (null) si no existe o el token no corresponde: no revela pedidos. */
export async function orderForReview(number: string, token: unknown, now = new Date()): Promise<{ order: ReviewOrder; link: "ok" | "expired" } | null> {
  if (!/^SNFC-\d{4}-\d{6,}$/.test(number)) return null;
  const order = await prisma.publicOrder.findUnique({ where: { number }, select: REVIEW_SELECT });
  if (!order) return null;
  const c = checkReviewToken(order, token, now);
  return c === "invalid" ? null : { order, link: c };
}

export class TotalAcceptanceError extends Error { constructor(message: string, public status = 409) { super(message); } }
/**
 * Cliente · Acepta el total vigente. Exige enlace válido y vigente, total definido, cotización vigente, sin pago y la
 * MISMA versión y monto que el cliente vio. Idempotente: aceptar dos veces la misma versión no cambia nada.
 */
export async function acceptTotal(number: string, token: unknown, seen: { version: number; totalClp: number }, now = new Date()) {
  const r = await orderForReview(number, token, now);
  if (!r) throw new TotalAcceptanceError("Enlace no válido.", 404);
  if (r.link === "expired") throw new TotalAcceptanceError("El enlace venció. Pide a SmartNFC uno nuevo.", 410);
  const o = r.order;
  const stage = totalStage(o, now);
  if (stage === "accepted" && o.totalVersion === seen.version && o.totalClp === seen.totalClp) return { duplicate: true };
  if (stage !== "to_accept") throw new TotalAcceptanceError(stage === "awaiting_quote" ? "El despacho aún no está cotizado." : stage === "expired" ? "La cotización venció. SmartNFC debe cotizar de nuevo." : "Este pedido ya no admite aceptar el total.");
  if (o.totalVersion !== seen.version || o.totalClp !== seen.totalClp) throw new TotalAcceptanceError("El total cambió. Revisa el nuevo total antes de aceptarlo.");
  await prisma.$transaction(async tx => {
    const { count } = await tx.publicOrder.updateMany({
      where: { id: o.id, totalVersion: seen.version, totalClp: seen.totalClp, paymentStatus: "PENDING", status: { in: ["RECEIVED", "CONFIRMED"] }, OR: [{ totalAcceptedVersion: null }, { totalAcceptedVersion: { not: seen.version } }] },
      data: { totalAcceptedClp: seen.totalClp, totalAcceptedVersion: seen.version, totalAcceptedAt: now },
    });
    if (count !== 1) {
      const cur = await tx.publicOrder.findUnique({ where: { id: o.id }, select: { totalAcceptedVersion: true, totalAcceptedClp: true, totalVersion: true, totalClp: true } });
      if (cur && cur.totalAcceptedVersion === seen.version && cur.totalVersion === seen.version && cur.totalAcceptedClp === seen.totalClp) return; // aceptación simultánea: ya quedó
      throw new TotalAcceptanceError("El total cambió. Revisa el nuevo total antes de aceptarlo.");
    }
    await tx.publicOrderEvent.create({ data: { orderId: o.id, kind: "TOTAL_ACCEPTED", field: "totalClp", toValue: String(seen.totalClp), note: `Versión ${seen.version} · aceptado por el cliente con su enlace privado` } });
  });
  return { duplicate: false };
}
export { totalAccepted };
