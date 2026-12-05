// C3a · Persistencia de pedidos públicos (Prisma). Solo servidor: API pública de pedidos y SUPERADMIN.
// - El número SNFC-AÑO-CORRELATIVO se asigna dentro de la misma transacción que crea el pedido, con un contador por
//   año bloqueado por fila (INSERT … ON CONFLICT DO UPDATE … RETURNING): sin duplicados ni huecos ante concurrencia.
// - Envíos repetidos (misma clave de idempotencia) devuelven el mismo pedido.
// - Los originales se guardan en el adaptador aislado; la base guarda solo su huella, tamaño y clave.
// - Toda acción administrativa exige SUPERADMIN verificado por quien llama, deja historial y auditoría sin datos personales.
import { createHash, randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { inspectImage } from "../images/image-header";
import { assetKey, type OrderAssetStorage } from "./asset-storage";
import {
  UPLOAD_TOKEN_TTL_MS, canChangeOrderStatus, canChangeProduction, formatOrderNumber, hashToken, orderRetentionDays, orderYear, productionBlockers,
  type DesignReview, type LineDiagnostics, type OrderStatus, type PreparedOrder, type ProductionStatus,
} from "./rules";

export type CreatedOrder = { number: string; uploadToken: string | null; pendingAssets: string[]; duplicate: boolean };
const newToken = () => randomBytes(24).toString("base64url");
const json = (v: unknown) => v as Prisma.InputJsonValue;

async function replay(idempotencyKey: string, now: Date): Promise<CreatedOrder | null> {
  const o = await prisma.publicOrder.findUnique({ where: { idempotencyKey }, select: { id: true, number: true, status: true, assets: { where: { status: "PENDING" }, select: { ref: true } } } });
  if (!o) return null;
  // La clave de idempotencia (secreta, generada por el navegador) permite renovar el permiso de subida tras un corte.
  let uploadToken: string | null = null;
  if (o.status === "RECEIVED" && o.assets.length) {
    uploadToken = newToken();
    await prisma.publicOrder.update({ where: { id: o.id }, data: { uploadTokenHash: hashToken(uploadToken), uploadTokenExpiresAt: new Date(now.getTime() + UPLOAD_TOKEN_TTL_MS) } });
  }
  return { number: o.number, uploadToken, pendingAssets: o.assets.map(a => a.ref), duplicate: true };
}

export async function createOrder(p: PreparedOrder, now = new Date()): Promise<CreatedOrder> {
  const prior = await replay(p.input.idempotencyKey, now);
  if (prior) return prior;
  const { buyer } = p.input;
  const uploadToken = p.assets.length ? newToken() : null;
  try {
    const number = await prisma.$transaction(async tx => {
      const year = orderYear(now);
      const [{ last }] = await tx.$queryRaw<{ last: number }[]>`
        INSERT INTO "PublicOrderCounter" ("year", "last") VALUES (${year}, 1)
        ON CONFLICT ("year") DO UPDATE SET "last" = "PublicOrderCounter"."last" + 1 RETURNING "last"`;
      const number = formatOrderNumber(year, last);
      await tx.publicOrder.create({
        data: {
          number, idempotencyKey: p.input.idempotencyKey,
          buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryMode: buyer.delivery,
          shippingAddress: buyer.delivery === "shipping" ? json(buyer.address) : Prisma.JsonNull,
          documentType: buyer.document, invoice: buyer.document === "factura" ? json(buyer.invoice) : Prisma.JsonNull,
          productsSubtotalClp: p.priced.productsSubtotalClp, discountClp: p.priced.discountClp,
          shippingCostClp: p.priced.delivery?.costClp ?? null, totalClp: p.priced.totalClp,
          pricing: json(p.priced), fictitious: p.input.fictitious,
          consentVersion: p.input.consentVersion, consentAt: now,
          retainUntil: new Date(now.getTime() + orderRetentionDays(p.input.fictitious) * 86400_000),
          uploadTokenHash: uploadToken ? hashToken(uploadToken) : null, uploadTokenExpiresAt: uploadToken ? new Date(now.getTime() + UPLOAD_TOKEN_TTL_MS) : null,
          lines: { create: p.lines.map(l => {
            const pl = p.priced.lines[l.position];
            return {
              position: l.position, lineKey: l.key, productId: l.id, quantity: l.quantity, unitClp: pl.unitClp, subtotalClp: pl.subtotalClp, discountClp: pl.discountClp,
              options: json(pl.personalization?.options ?? {}), design: l.design ? json(l.design) : Prisma.JsonNull, diagnostics: json(l.diagnostics), designReview: l.designReview,
            };
          }) },
          assets: { create: p.assets.map(a => ({ ref: a.ref, kind: a.kind, width: a.width, height: a.height })) },
          events: { create: { kind: "CREATED", field: "status", toValue: "RECEIVED" } },
        },
      });
      return number;
    });
    return { number, uploadToken, pendingAssets: p.assets.map(a => a.ref), duplicate: false };
  } catch (e) {
    // Doble envío simultáneo: el otro ganó con la misma clave (el contador de este intento se revierte con la transacción).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") { const r = await replay(p.input.idempotencyKey, now); if (r) return r; }
    throw e;
  }
}

export class AssetRejectedError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Recibe el ORIGINAL de una imagen del pedido: permiso vigente, imagen válida y mismas dimensiones que el diseño. */
export async function receiveAsset(storage: OrderAssetStorage, number: string, token: string, ref: string, bytes: Uint8Array, now = new Date()) {
  const o = await prisma.publicOrder.findUnique({ where: { number }, select: { id: true, status: true, uploadTokenHash: true, uploadTokenExpiresAt: true } });
  const tokenOk = !!o?.uploadTokenHash && o.uploadTokenHash === hashToken(token) && !!o.uploadTokenExpiresAt && o.uploadTokenExpiresAt > now;
  if (!o || !tokenOk) throw new AssetRejectedError("Permiso de subida no válido o vencido.", 403);
  if (o.status === "CANCELLED" || o.status === "COMPLETED") throw new AssetRejectedError("El pedido ya no admite archivos.", 409);
  const a = await prisma.publicOrderAsset.findUnique({ where: { orderId_ref: { orderId: o.id, ref } } });
  if (!a) throw new AssetRejectedError("Archivo no esperado en este pedido.", 404);
  const info = inspectImage(bytes);
  if (!info) throw new AssetRejectedError("Solo se aceptan imágenes PNG o JPG válidas de hasta 15 MB.", 415);
  if (info.w !== a.width || info.h !== a.height) throw new AssetRejectedError("El archivo no corresponde a la imagen del diseño.", 422);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (a.status === "RECEIVED") {
    if (a.sha256 === sha256) return { ref, duplicate: true };
    throw new AssetRejectedError("Este archivo ya fue recibido.", 409);
  }
  const key = assetKey(o.id, a.id);
  await storage.put(key, bytes);
  const { count } = await prisma.publicOrderAsset.updateMany({ where: { id: a.id, status: "PENDING" }, data: { status: "RECEIVED", mimeType: info.type, bytes: bytes.length, sha256, storageKey: key, receivedAt: now } });
  if (count !== 1) { const cur = await prisma.publicOrderAsset.findUnique({ where: { id: a.id }, select: { sha256: true } }); if (cur?.sha256 !== sha256) throw new AssetRejectedError("Este archivo ya fue recibido.", 409); }
  const pending = await prisma.publicOrderAsset.count({ where: { orderId: o.id, status: "PENDING" } });
  if (!pending) await prisma.publicOrder.update({ where: { id: o.id }, data: { uploadTokenHash: null, uploadTokenExpiresAt: null, events: { create: { kind: "ASSETS_COMPLETE" } } } });
  return { ref, duplicate: false, pending };
}

// ---------- SUPERADMIN ----------
export class StaleOrderError extends Error {}
const audit = (tx: Prisma.TransactionClient, actorUserId: string, action: string, id: string, metadata: Record<string, unknown>) =>
  tx.adminAuditLog.create({ data: { actorUserId, action, entityType: "PublicOrder", entityId: id, metadata: JSON.stringify(metadata) } });

export const getOrder = (id: string) => prisma.publicOrder.findUnique({
  where: { id },
  include: { lines: { orderBy: { position: "asc" } }, assets: { orderBy: { createdAt: "asc" } }, events: { orderBy: { createdAt: "asc" } } },
});
export type OrderDetail = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

export function blockersOf(o: OrderDetail) {
  return productionBlockers({
    status: o.status, paymentStatus: o.paymentStatus,
    lines: o.lines.map(l => ({ lineKey: l.lineKey, productId: l.productId, designReview: l.designReview, profileCardId: l.profileCardId, diagnostics: l.diagnostics as unknown as LineDiagnostics })),
    assets: o.assets.map(a => ({ ref: a.ref, status: a.status })),
  });
}

export async function listOrders(f: { q?: string; status?: OrderStatus } = {}) {
  const q = f.q?.trim().slice(0, 40);
  return prisma.publicOrder.findMany({
    where: { ...(f.status ? { status: f.status } : {}), ...(q ? { OR: [{ number: { contains: q, mode: "insensitive" } }, { buyerName: { contains: q, mode: "insensitive" } }] } : {}) },
    orderBy: { createdAt: "desc" }, take: 200,
    select: { id: true, number: true, createdAt: true, buyerName: true, fictitious: true, status: true, paymentStatus: true, productionStatus: true, productsSubtotalClp: true, totalClp: true, deliveryMode: true,
      lines: { select: { quantity: true, productId: true, designReview: true } }, assets: { select: { status: true } } },
  });
}

export async function changeOrderStatus(actorUserId: string, id: string, to: OrderStatus, note?: string | null) {
  const o = await prisma.publicOrder.findUnique({ where: { id }, select: { status: true, number: true, productionStatus: true } });
  if (!o) throw new Error("Pedido inexistente.");
  if (!canChangeOrderStatus(o.status, to)) throw new Error("Cambio de estado no permitido.");
  if (to === "COMPLETED" && o.productionStatus !== "DELIVERED") throw new Error("Solo se completa un pedido entregado.");
  if (to === "CANCELLED" && o.productionStatus !== "NOT_STARTED") throw new Error("No se puede cancelar un pedido en fabricación desde aquí.");
  await prisma.$transaction(async tx => {
    const { count } = await tx.publicOrder.updateMany({ where: { id, status: o.status }, data: { status: to, ...(to === "CANCELLED" ? { uploadTokenHash: null, uploadTokenExpiresAt: null } : {}) } });
    if (count !== 1) throw new StaleOrderError("El pedido cambió mientras lo editabas. Recarga e intenta de nuevo.");
    await tx.publicOrderEvent.create({ data: { orderId: id, kind: "STATUS_CHANGE", field: "status", fromValue: o.status, toValue: to, actorUserId, note: note?.trim().slice(0, 500) || null } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_STATUS", id, { number: o.number, from: o.status, to });
  });
}

export async function reviewLineDesign(actorUserId: string, lineId: string, decision: Extract<DesignReview, "APPROVED" | "CHANGES_REQUESTED">, note?: string | null) {
  const l = await prisma.publicOrderLine.findUnique({ where: { id: lineId }, select: { orderId: true, designReview: true, order: { select: { number: true, status: true, productionStatus: true } } } });
  if (!l) throw new Error("Línea inexistente.");
  if (l.designReview === "NOT_REQUIRED") throw new Error("Esta línea no tiene diseño que revisar.");
  if (l.order.status === "CANCELLED" || l.order.productionStatus !== "NOT_STARTED") throw new Error("El diseño ya no se puede revisar.");
  await prisma.$transaction(async tx => {
    const { count } = await tx.publicOrderLine.updateMany({ where: { id: lineId, designReview: l.designReview }, data: { designReview: decision, designReviewedAt: new Date(), designReviewedById: actorUserId } });
    if (count !== 1) throw new StaleOrderError("La revisión cambió mientras la editabas. Recarga e intenta de nuevo.");
    await tx.publicOrderEvent.create({ data: { orderId: l.orderId, kind: "DESIGN_REVIEW", field: `line:${lineId}`, fromValue: l.designReview, toValue: decision, actorUserId, note: note?.trim().slice(0, 500) || null } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_DESIGN_REVIEW", l.orderId, { number: l.order.number, lineId, decision });
  });
}

/** Avanza la fabricación. Iniciarla exige que no haya bloqueos (pago, archivos, QR definitivo, textos y revisión). */
export async function changeProduction(actorUserId: string, id: string, to: ProductionStatus) {
  const o = await getOrder(id);
  if (!o) throw new Error("Pedido inexistente.");
  if (!canChangeProduction(o.productionStatus, to)) throw new Error("Cambio de fabricación no permitido.");
  if (to === "IN_PRODUCTION") { const b = blockersOf(o); if (b.length) throw new Error(`No se puede fabricar: ${b.join(" ")}`); }
  await prisma.$transaction(async tx => {
    const { count } = await tx.publicOrder.updateMany({ where: { id, productionStatus: o.productionStatus, status: "CONFIRMED" }, data: { productionStatus: to } });
    if (count !== 1) throw new StaleOrderError("El pedido cambió mientras lo editabas. Recarga e intenta de nuevo.");
    await tx.publicOrderEvent.create({ data: { orderId: id, kind: "PRODUCTION_CHANGE", field: "productionStatus", fromValue: o.productionStatus, toValue: to, actorUserId } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_PRODUCTION", id, { number: o.number, from: o.productionStatus, to });
  });
}

export async function readAsset(storage: OrderAssetStorage, assetId: string) {
  const a = await prisma.publicOrderAsset.findUnique({ where: { id: assetId }, select: { status: true, storageKey: true, mimeType: true, ref: true, order: { select: { number: true } } } });
  if (!a || a.status !== "RECEIVED" || !a.storageKey || !a.mimeType) return null;
  const bytes = await storage.get(a.storageKey);
  return bytes ? { bytes, mimeType: a.mimeType, name: `${a.order.number}-${a.ref}.${a.mimeType === "image/png" ? "png" : "jpg"}` } : null;
}

/**
 * Conservación: elimina pedidos vencidos (retainUntil) que ya no están activos —cancelados, completados o ficticios sin
 * fabricación en curso— junto con sus originales. No se programa en C3a: se ejecuta solo de forma explícita.
 */
export async function purgeExpiredOrders(storage: OrderAssetStorage, now = new Date()) {
  const rows = await prisma.publicOrder.findMany({
    where: { retainUntil: { lt: now }, OR: [{ status: { in: ["CANCELLED", "COMPLETED"] } }, { fictitious: true, productionStatus: { in: ["NOT_STARTED", "DELIVERED"] } }] },
    select: { id: true, assets: { select: { storageKey: true } } }, take: 500,
  });
  for (const r of rows) {
    for (const a of r.assets) if (a.storageKey) await storage.remove(a.storageKey);
    await prisma.publicOrder.delete({ where: { id: r.id } });
  }
  return rows.length;
}
