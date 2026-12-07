// C3a/C3b.1 · Persistencia de pedidos públicos (Prisma). Solo servidor: API pública de pedidos y SUPERADMIN.
// - El número SNFC-AÑO-CORRELATIVO se asigna dentro de la misma transacción que crea el pedido, con un contador por
//   año bloqueado por fila (INSERT … ON CONFLICT DO UPDATE … RETURNING): sin duplicados ni huecos ante concurrencia.
// - Envíos repetidos (misma clave de idempotencia) devuelven el mismo pedido.
// - C3b.1: cada imagen se guarda en su VERSIÓN DE PRODUCCIÓN (optimizada en el navegador, o el original cuando
//   optimizar comprometería la impresión), con clave por contenido (SHA-256): un archivo compartido por varias líneas se
//   sube y se guarda una sola vez por pedido. Nada se marca recibido sin validarlo en servidor (sharp, huella, tamaño,
//   proporción y resolución). La base guarda solo metadatos; nunca la imagen.
// - Toda acción administrativa exige SUPERADMIN verificado por quien llama, deja historial y auditoría sin datos personales.
import { randomBytes } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../prisma";
import { ASSET_PREFIXES, StorageUnavailableError, assetKey, isAssetKey, type AssetPrefix, type OrderAssetStorage, type UploadGrant } from "./asset-storage";
import { ImageVerificationError, verifyImage, type VerifiedImage } from "./verify-image";
import { effectivePrintDpi, sameAspect } from "./image-plan";
import { DEFAULT_QUOTE_VALIDITY_DAYS, reviewPath, reviewToken } from "./delivery";
import {
  UPLOAD_TOKEN_TTL_MS, canChangeOrderStatus, canChangeProduction, formatOrderNumber, hashToken, orderRetentionDays, orderYear, productionBlockers,
  type DesignReview, type LineDiagnostics, type OrderStatus, type PreparedOrder, type ProductionStatus,
} from "./rules";

export type PendingUpload = { sha256: string; type: string; bytes: number; grant: UploadGrant };
/** D1 · `reviewPath`: enlace privado y temporal para consultar y aceptar el total (se muestra al cliente; no se envía). */
/** D1 · Enlace privado del pedido. Sin secreto configurado no hay enlace (falla cerrado), pero el pedido igual se registra. */
function safeReviewPath(number: string, id: string, nonce: string | null) {
  if (!nonce) return null;
  try { return reviewPath(number, reviewToken(id, nonce)); } catch { return null; }
}
export type CreatedOrder = { number: string; uploadToken: string | null; uploads: PendingUpload[]; duplicate: boolean; reviewPath: string | null };
const newToken = () => randomBytes(24).toString("base64url");
const json = (v: unknown) => v as Prisma.InputJsonValue;

/** Subidas pendientes del pedido, una por archivo distinto (deduplicadas por SHA-256). */
async function pendingUploads(storage: OrderAssetStorage, orderId: string): Promise<PendingUpload[]> {
  const rows = await prisma.publicOrderAsset.findMany({ where: { orderId, status: "PENDING", expectedSha256: { not: null } }, select: { expectedSha256: true, mimeType: true, bytes: true } });
  const seen = new Map<string, PendingUpload>();
  for (const r of rows) if (!seen.has(r.expectedSha256!)) seen.set(r.expectedSha256!, { sha256: r.expectedSha256!, type: r.mimeType!, bytes: r.bytes!, grant: storage.uploadGrant(assetKey(orderId, r.expectedSha256!, r.mimeType!, storage.prefix)) });
  return [...seen.values()];
}

async function replay(storage: OrderAssetStorage, idempotencyKey: string, now: Date): Promise<CreatedOrder | null> {
  const o = await prisma.publicOrder.findUnique({ where: { idempotencyKey }, select: { id: true, number: true, status: true, reviewNonce: true } });
  if (!o) return null;
  // La clave de idempotencia (secreta, generada por el navegador) permite renovar el permiso de subida tras un corte.
  const uploads = o.status === "RECEIVED" ? await pendingUploads(storage, o.id) : [];
  let uploadToken: string | null = null;
  if (uploads.length) {
    uploadToken = newToken();
    await prisma.publicOrder.update({ where: { id: o.id }, data: { uploadTokenHash: hashToken(uploadToken), uploadTokenExpiresAt: new Date(now.getTime() + UPLOAD_TOKEN_TTL_MS) } });
  }
  return { number: o.number, uploadToken, uploads, duplicate: true, reviewPath: safeReviewPath(o.number, o.id, o.reviewNonce) };
}

export async function createOrder(p: PreparedOrder, storage: OrderAssetStorage, now = new Date()): Promise<CreatedOrder> {
  const prior = await replay(storage, p.input.idempotencyKey, now);
  if (prior) return prior;
  const { buyer } = p.input;
  const uploadToken = p.assets.some(a => a.declared) ? newToken() : null;
  // D1 · Enlace privado de revisión del total, con la vigencia configurada (7 días por defecto).
  const validityDays = (await prisma.commerceDeliverySetting.findUnique({ where: { id: "default" }, select: { quoteValidityDays: true } }))?.quoteValidityDays ?? DEFAULT_QUOTE_VALIDITY_DAYS;
  const reviewNonce = randomBytes(18).toString("base64url");
  const d = p.priced.delivery;
  try {
    const id = await prisma.$transaction(async tx => {
      const year = orderYear(now);
      const [{ last }] = await tx.$queryRaw<{ last: number }[]>`
        INSERT INTO "PublicOrderCounter" ("year", "last") VALUES (${year}, 1)
        ON CONFLICT ("year") DO UPDATE SET "last" = "PublicOrderCounter"."last" + 1 RETURNING "last"`;
      const o = await tx.publicOrder.create({
        data: {
          number: formatOrderNumber(year, last), idempotencyKey: p.input.idempotencyKey,
          buyerName: buyer.name, buyerEmail: buyer.email, buyerPhone: buyer.phone, deliveryMode: buyer.delivery,
          shippingAddress: buyer.delivery !== "pickup" ? json(buyer.address) : Prisma.JsonNull,
          deliveryDetails: d ? json({ label: d.label, location: d.location, hours: d.hours ?? null, leadTime: d.leadTime, coverage: d.coverage }) : Prisma.JsonNull,
          totalVersion: p.priced.totalClp === null ? 0 : 1, reviewNonce, reviewExpiresAt: new Date(now.getTime() + validityDays * 86400_000),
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
          assets: { create: p.assets.map(a => ({
            ref: a.ref, kind: a.kind, width: a.width, height: a.height,
            printWidthMm: a.plan.printWidthMm, targetWidth: a.plan.targetWidth, minWidth: a.plan.minWidth,
            ...(a.declared ? {
              expectedSha256: a.declared.sha256, mimeType: a.declared.type, bytes: a.declared.bytes, variant: a.declared.variant,
              originalBytes: a.declared.originalBytes, originalWidth: a.width, originalHeight: a.height, storedWidth: a.declared.width, storedHeight: a.declared.height,
            } : {}),
          })) },
          events: { create: { kind: "CREATED", field: "status", toValue: "RECEIVED" } },
        },
        select: { id: true },
      });
      return o.id;
    });
    const o = await prisma.publicOrder.findUniqueOrThrow({ where: { id }, select: { number: true } });
    return { number: o.number, uploadToken, uploads: uploadToken ? await pendingUploads(storage, id) : [], duplicate: false, reviewPath: safeReviewPath(o.number, id, reviewNonce) };
  } catch (e) {
    // Doble envío simultáneo: el otro ganó con la misma clave (el contador de este intento se revierte con la transacción).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") { const r = await replay(storage, p.input.idempotencyKey, now); if (r) return r; }
    throw e;
  }
}

export class AssetRejectedError extends Error { constructor(message: string, readonly status: number) { super(message); } }

/** Permiso vigente y filas del pedido que esperan ese archivo (puede haber varias: imagen compartida). */
async function authorize(number: string, token: string, sha256: string, now: Date) {
  const o = await prisma.publicOrder.findUnique({ where: { number }, select: { id: true, status: true, uploadTokenHash: true, uploadTokenExpiresAt: true } });
  const tokenOk = !!o?.uploadTokenHash && o.uploadTokenHash === hashToken(token) && !!o.uploadTokenExpiresAt && o.uploadTokenExpiresAt > now;
  if (!o || !tokenOk) throw new AssetRejectedError("Permiso de subida no válido o vencido.", 403);
  if (o.status !== "RECEIVED") throw new AssetRejectedError("El pedido ya no admite archivos.", 409);
  const rows = await prisma.publicOrderAsset.findMany({ where: { orderId: o.id, expectedSha256: sha256 } });
  if (!rows.length) throw new AssetRejectedError("Archivo no esperado en este pedido.", 404);
  return { orderId: o.id, rows };
}

/** Valida el archivo contra lo declarado y el diseño; registra metadatos y resolución de cada uso; cierra el permiso al completar. */
async function finalize(orderId: string, rows: Awaited<ReturnType<typeof authorize>>["rows"], v: VerifiedImage, key: string, now: Date) {
  const r0 = rows[0];
  if (v.type !== r0.mimeType || v.width !== r0.storedWidth || v.height !== r0.storedHeight || !sameAspect(v.width, v.height, r0.width, r0.height)) {
    throw new ImageVerificationError("El archivo no corresponde a la imagen declarada del diseño.", 422);
  }
  await prisma.$transaction(rows.filter(r => r.status === "PENDING").map(r => prisma.publicOrderAsset.updateMany({
    where: { id: r.id, status: "PENDING" },
    data: { status: "RECEIVED", sha256: v.sha256, bytes: v.bytes, storageKey: key, storedWidth: v.width, storedHeight: v.height, effectiveDpi: effectivePrintDpi(r, v.width), lowResolution: v.width < r.minWidth, receivedAt: now },
  })));
  const pending = await prisma.publicOrderAsset.count({ where: { orderId, status: "PENDING", expectedSha256: { not: null } } });
  if (!pending) await prisma.publicOrder.updateMany({ where: { id: orderId, uploadTokenHash: { not: null } }, data: { uploadTokenHash: null, uploadTokenExpiresAt: null } }).then(async r => { if (r.count) await prisma.publicOrderEvent.create({ data: { orderId, kind: "ASSETS_COMPLETE" } }); });
  return pending;
}

/** Modo «server» (adaptador local): el navegador envía el archivo a nuestra ruta; se valida y luego se guarda. */
export async function receiveAsset(storage: OrderAssetStorage, number: string, token: string, sha256: string, bytes: Uint8Array, now = new Date()) {
  const { orderId, rows } = await authorize(number, token, sha256, now);
  if (rows.every(r => r.status === "RECEIVED")) return { sha256, duplicate: true, pending: 0 };
  let v: VerifiedImage;
  try { v = await verifyImage(bytes, { sha256, type: rows[0].mimeType ?? undefined }); } catch (e) { throw e instanceof ImageVerificationError ? new AssetRejectedError(e.message, e.status) : e; }
  const key = assetKey(orderId, sha256, v.type, storage.prefix);
  try {
    if (v.type !== rows[0].mimeType || v.width !== rows[0].storedWidth || v.height !== rows[0].storedHeight) throw new ImageVerificationError("El archivo no corresponde a la imagen declarada del diseño.", 422);
    await storage.put(key, bytes, v.type);
    return { sha256, duplicate: false, pending: await finalize(orderId, rows, v, key, now) };
  } catch (e) { throw e instanceof ImageVerificationError ? new AssetRejectedError(e.message, e.status) : e; }
}

/** Modo «direct» (Blob privado): el navegador ya subió el archivo; el servidor lo descarga y lo valida antes de aceptarlo. */
export async function completeDirectUpload(storage: OrderAssetStorage, number: string, token: string, sha256: string, now = new Date()) {
  const { orderId, rows } = await authorize(number, token, sha256, now);
  if (rows.every(r => r.status === "RECEIVED")) return { sha256, duplicate: true, pending: 0 };
  const key = assetKey(orderId, sha256, rows[0].mimeType ?? "", storage.prefix);
  const bytes = await storage.get(key);
  if (!bytes) throw new AssetRejectedError("El archivo aún no llega al almacenamiento.", 409);
  try {
    const v = await verifyImage(bytes, { sha256, type: rows[0].mimeType ?? undefined });
    return { sha256, duplicate: false, pending: await finalize(orderId, rows, v, key, now) };
  } catch (e) {
    if (e instanceof ImageVerificationError) { await storage.remove(key).catch(() => {}); throw new AssetRejectedError(e.message, e.status); } // archivo inválido: se descarta
    throw e;
  }
}

/** Permiso de subida directa: ruta exacta de un archivo esperado y pendiente del pedido (onBeforeGenerateToken). */
export async function directUploadTarget(number: string, token: string, pathname: string, now = new Date(), prefix: AssetPrefix = ASSET_PREFIXES.production) {
  // C3b.2 · Solo rutas dentro del prefijo autorizado del entorno.
  const m = isAssetKey(pathname, prefix) ? /^(?:preview\/)?orders\/([a-z0-9]{8,40})\/([a-f0-9]{64})\.(png|jpg)$/.exec(pathname) : null;
  if (!m) throw new AssetRejectedError("Ruta no válida.", 400);
  const { orderId, rows } = await authorize(number, token, m[2], now);
  const r = rows.find(x => x.status === "PENDING");
  if (orderId !== m[1] || !r || assetKey(orderId, m[2], r.mimeType ?? "", prefix) !== pathname) throw new AssetRejectedError("Archivo no esperado en este pedido.", 404);
  return { contentType: r.mimeType!, maxBytes: r.bytes!, validUntil: new Date(Math.min(now.getTime() + 15 * 60_000, now.getTime() + UPLOAD_TOKEN_TTL_MS)) };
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
    assets: o.assets.map(a => ({ ref: a.ref, status: a.status, lowResolution: a.lowResolution, resolutionAccepted: !!a.resolutionAcceptedAt })),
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
  const name = `${a.order.number}-${a.ref}.${a.mimeType === "image/png" ? "png" : "jpg"}`;
  // C3b.2 · Si el almacenamiento lo permite, se entrega en flujo continuo (originales grandes); si no, completo.
  if (storage.stream) { const body = await storage.stream(a.storageKey); return body ? { body, mimeType: a.mimeType, name } : null; }
  const bytes = await storage.get(a.storageKey);
  return bytes ? { body: new Uint8Array(bytes), mimeType: a.mimeType, name } : null;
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
    // Las claves son por pedido: un archivo compartido entre líneas se borra una vez y nunca afecta a otro pedido.
    for (const key of new Set(r.assets.map(a => a.storageKey).filter((k): k is string => !!k))) await storage.remove(key);
    await prisma.publicOrder.delete({ where: { id: r.id } });
  }
  return rows.length;
}

/** Revisión humana: acepta una imagen bajo 300 ppp (queda registrada). Levanta solo ese bloqueo. */
export async function acceptLowResolution(actorUserId: string, assetId: string) {
  const a = await prisma.publicOrderAsset.findUnique({ where: { id: assetId }, select: { orderId: true, lowResolution: true, resolutionAcceptedAt: true, effectiveDpi: true, order: { select: { number: true, productionStatus: true, status: true } } } });
  if (!a || !a.lowResolution || a.resolutionAcceptedAt) throw new Error("Esta imagen no requiere aceptar su resolución.");
  if (a.order.status === "CANCELLED" || a.order.productionStatus !== "NOT_STARTED") throw new Error("El pedido ya no admite esta revisión.");
  await prisma.$transaction(async tx => {
    const { count } = await tx.publicOrderAsset.updateMany({ where: { id: assetId, resolutionAcceptedAt: null }, data: { resolutionAcceptedAt: new Date(), resolutionAcceptedById: actorUserId } });
    if (count !== 1) throw new StaleOrderError("La revisión cambió mientras la editabas. Recarga e intenta de nuevo.");
    await tx.publicOrderEvent.create({ data: { orderId: a.orderId, kind: "RESOLUTION_ACCEPTED", field: `asset:${assetId}`, toValue: `${a.effectiveDpi ?? "?"} ppp`, actorUserId } });
    await audit(tx, actorUserId, "PUBLIC_ORDER_RESOLUTION_ACCEPTED", a.orderId, { number: a.order.number, assetId, dpi: a.effectiveDpi });
  });
}

/** Resumen de almacenamiento desde los metadatos registrados (sin leer archivos). Un archivo compartido cuenta una vez. */
export async function storageSummary(orderId?: string) {
  const rows = await prisma.publicOrderAsset.findMany({ where: { status: "RECEIVED", ...(orderId ? { orderId } : {}) }, select: { storageKey: true, bytes: true, originalBytes: true, variant: true } });
  const files = new Map<string, { bytes: number; originalBytes: number; optimized: boolean }>();
  for (const r of rows) if (r.storageKey && !files.has(r.storageKey)) files.set(r.storageKey, { bytes: r.bytes ?? 0, originalBytes: r.originalBytes ?? r.bytes ?? 0, optimized: r.variant === "optimized" });
  const list = [...files.values()];
  const stored = list.reduce((a, f) => a + f.bytes, 0), original = list.reduce((a, f) => a + f.originalBytes, 0);
  return { files: list.length, uses: rows.length, optimized: list.filter(f => f.optimized).length, storedBytes: stored, originalBytes: original, savedBytes: Math.max(0, original - stored), savedPct: original ? Math.round((1 - stored / original) * 100) : 0 };
}

/**
 * Archivos huérfanos: objetos bajo `orders/` sin ningún uso registrado como recibido, que no pertenecen a una subida
 * activa (permiso vigente) y que tienen más de `graceMs` (48 h por defecto, ORDER_ORPHAN_GRACE_HOURS). No se programa
 * en C3b.1: se ejecuta solo de forma explícita.
 */
export async function findOrphanObjects(storage: OrderAssetStorage, now = new Date(), graceMs = orphanGraceMs()) {
  // C3b.2 · La limpieza GENERAL de huérfanos solo corre con el prefijo de producción: nunca desde Preview, cuya base no
  // conoce los archivos de producción y los trataría como huérfanos.
  if (storage.prefix !== ASSET_PREFIXES.production || (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production"))
    throw new StorageUnavailableError("La limpieza general de huérfanos está deshabilitada fuera de producción.");
  const objects = (await storage.list(storage.prefix)).filter(o => isAssetKey(o.key, storage.prefix));
  const used = new Set((await prisma.publicOrderAsset.findMany({ where: { storageKey: { not: null } }, select: { storageKey: true } })).map(r => r.storageKey!));
  const active = await prisma.publicOrderAsset.findMany({ where: { status: "PENDING", expectedSha256: { not: null }, order: { uploadTokenExpiresAt: { gt: now } } }, select: { orderId: true, expectedSha256: true, mimeType: true } });
  for (const a of active) used.add(assetKey(a.orderId, a.expectedSha256!, a.mimeType!, storage.prefix));
  return objects.filter(o => !used.has(o.key) && now.getTime() - o.uploadedAt.getTime() > graceMs);
}
export const orphanGraceMs = (env: NodeJS.ProcessEnv = process.env) => { const h = Number(env.ORDER_ORPHAN_GRACE_HOURS); return (Number.isFinite(h) && h >= 1 && h <= 720 ? h : 48) * 3600_000; };
export async function deleteOrphanObjects(storage: OrderAssetStorage, now = new Date(), graceMs = orphanGraceMs()) {
  const orphans = await findOrphanObjects(storage, now, graceMs);
  for (const o of orphans) await storage.remove(o.key);
  return orphans.map(o => o.key);
}
