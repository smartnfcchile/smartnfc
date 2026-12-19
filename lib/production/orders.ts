// SmartNFC Core · E1.7 — órdenes de fabricación persistentes: emisión, consulta y cancelación.
//
// Emisión: una sola transacción lee el estado real del lote con las filas bloqueadas, aplica todos los bloqueos comerciales,
// congela la orden P2b (buildOrder), la guarda con sus unidades y la audita. Si algo falla no queda nada.
// Idempotencia: cada emisión lleva una CLAVE DE SOLICITUD (UUID). Repetirla devuelve la misma orden; con otros datos se rechaza.
// Doble asignación: las unidades quedan comprometidas por una restricción única de la base (committedUnitId).
//
// ORDEN DE BLOQUEO (no cambiarlo: evita interbloqueos con el resto del sistema):
//   clave de solicitud → ProductionBatch → PetTag (por id) → ProductUnit (por número) → ProductSku (por id).
//   La activación de un cliente bloquea PetTag → ProductUnit; la asignación de SKU, ProductUnit → ProductSku; la recepción y la
//   conciliación, ProductionBatch → ProductUnit. El lote se bloquea con FOR NO KEY UPDATE: serializa emisiones, cancelaciones y
//   recepciones del mismo lote sin frenar las inserciones que solo lo referencian.
//
// Entrega: la primera descarga de archivos marca la orden como entregada al proveedor. Cancelar una orden entregada NO libera sus
// unidades: quedan retenidas hasta que una verificación física acredite, número por número, que la pieza no existe.
//
// Solo datos públicos: todo texto libre se revisa antes de guardarlo (private-text.ts). Las acciones verifican SUPERADMIN antes.
import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { ProductionError, getOrderSnapshot } from "./identity";
import { assertBatchNotRetired } from "./batch-retired";
import { isPrivateFileConfirmed } from "./creation-guard";
import {
  OrderError, buildOrder, compareOrderWithSnapshot, compressSerials, evaluateSelection, orderIdFor, parseOrder, serializeOrder,
  type ManufacturingOrder, type OrderSnapshot, type PrintConfig, type SelectionInput,
} from "./manufacturing-order";
import { buildOrderPackage } from "./order-package";
import { CANCEL_REASON_MAX, CANCEL_REASON_MIN, commercialBlockers, reviewToken, type OrderGate } from "./order-rules";
import { assertNoPrivateCode } from "./private-text";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
const cleanText = (v: unknown) => String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();

export type IssueOrderInput = {
  batchId: string; requestKey: string; selection: SelectionInput; print: PrintConfig; qrMmBySku: Record<string, number>;
  supplier: string; notes?: string | null; replacesOrderId?: string | null;
  /** reviewToken de lo mostrado al operador. */
  reviewed: string; actorUserId: string;
};
export type IssueOrderResult = { status: "issued" | "already_issued"; id: string; orderRef: string; totalUnits: number; sha256: string; cancelled: boolean };
/** Solo para pruebas: pausas o fallos dentro de la transacción. Las acciones de servidor no los usan. */
export type OrderHooks = { afterOrder?: (tx: Tx) => Promise<void>; beforeCommit?: (tx: Tx) => Promise<void> };

// ─── Estado que condiciona la emisión ──────────────────────────────────────────────────────────────────────

export async function getOrderGate(batchId: string, db: Db | Tx = prisma): Promise<OrderGate> {
  const b = await db.productionBatch.findUniqueOrThrow({ where: { id: batchId }, select: { status: true, creation: { select: { id: true } } } });
  const taken = await db.productionOrderUnit.findMany({ where: { committedUnitId: { not: null }, order: { productionBatchId: batchId } },
    select: { serial: true, order: { select: { orderRef: true, status: true } } }, orderBy: { serial: "asc" } });
  return {
    privateFile: !b.creation ? "UNVERIFIABLE" : (await isPrivateFileConfirmed(batchId, db)) ? "VERIFIED" : "PENDING",
    batchStatus: b.status, commitments: taken.map(t => ({ serial: t.serial, orderRef: t.order.orderRef, held: t.order.status === "CANCELLED" })),
  };
}

// ─── Emisión ───────────────────────────────────────────────────────────────────────────────────────────────

function validate(input: IssueOrderInput) {
  const requestKey = String(input?.requestKey ?? "").toLowerCase();
  if (!UUID_RE.test(requestKey)) throw new ProductionError("Solicitud inválida: falta la clave de la solicitud. Recarga la página.");
  const supplier = cleanText(input.supplier), notes = cleanText(input.notes) || null;
  if (!supplier || supplier.length > 80) throw new ProductionError("Indica el proveedor (máximo 80 caracteres).");
  if (notes && notes.length > 600) throw new ProductionError("Las observaciones admiten máximo 600 caracteres.");
  const sel = input.selection?.selection;
  if (sel?.scope !== "all" && !(sel?.scope === "serials" && Array.isArray(sel.serials) && sel.serials.length && sel.serials.length <= 5000
    && sel.serials.every(n => Number.isSafeInteger(n) && n > 0))) throw new ProductionError("Selecciona las unidades de la orden.");
  const skus = [...new Set((input.selection.skus ?? []).map(String))].sort();
  const selection: SelectionInput = { selection: sel.scope === "all" ? { scope: "all" } : { scope: "serials", serials: [...new Set(sel.serials)].sort((a, b) => a - b) }, skus };
  const p = input.print ?? ({} as PrintConfig);
  const print: PrintConfig = { format: p.format, orientation: p.orientation, customWidthMm: p.customWidthMm ?? null, customHeightMm: p.customHeightMm ?? null,
    quietModules: p.quietModules, gapMm: p.gapMm, marginMm: p.marginMm, labelPt: p.labelPt };
  const qrMmBySku = Object.fromEntries(Object.entries(input.qrMmBySku ?? {}).slice(0, 200).map(([k, v]) => [k, Number(v)] as const).sort(([a], [b]) => (a < b ? -1 : 1)));
  const replacesOrderId = input.replacesOrderId || null;
  const requestSha256 = createHash("sha256").update(JSON.stringify([input.batchId, selection, print, qrMmBySku, supplier, notes, replacesOrderId])).digest("hex");
  return { requestKey, requestSha256, supplier, notes, selection, print, qrMmBySku, replacesOrderId };
}

async function existingOrder(db: Db | Tx, requestKey: string, requestSha256: string): Promise<IssueOrderResult | null> {
  const o = await db.productionOrder.findUnique({ where: { requestKey }, select: { id: true, orderRef: true, totalUnits: true, sha256: true, requestSha256: true, status: true } });
  if (!o) return null;
  if (o.requestSha256 !== requestSha256) throw new ProductionError(`Esta solicitud ya emitió la orden ${o.orderRef} con datos distintos. Recarga la página para preparar otra orden.`);
  return { status: "already_issued", id: o.id, orderRef: o.orderRef, totalUnits: o.totalUnits, sha256: o.sha256, cancelled: o.status === "CANCELLED" };
}

/** Bloquea el lote (serializa emisiones, cancelaciones y recepciones del mismo lote). */
export const lockBatch = (tx: Tx, batchId: string) => tx.$queryRaw<{ id: string; ref: string; petTagBatchId: string | null }[]>`
  SELECT "id", "ref", "petTagBatchId" FROM "ProductionBatch" WHERE "id" = ${batchId} FOR NO KEY UPDATE`;

export async function issueOrder(input: IssueOrderInput, db: Db = prisma, hooks: OrderHooks = {}): Promise<IssueOrderResult> {
  const v = validate(input);
  const prior = await existingOrder(db, v.requestKey, v.requestSha256);
  if (prior) return prior;
  await assertNoPrivateCode(db, { Proveedor: v.supplier, Observaciones: v.notes });
  try {
    return await db.$transaction(async tx => {
      // Dos envíos simultáneos de la MISMA solicitud: el segundo espera y encuentra la orden ya emitida.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"production-order-issue:" + v.requestKey}, 0))`;
      const again = await existingOrder(tx, v.requestKey, v.requestSha256);
      if (again) return again;
      const [batch] = await lockBatch(tx, input.batchId);
      if (!batch) throw new ProductionError("Lote de fabricación no encontrado.");
      let revision = 1;
      if (v.replacesOrderId) {
        const prev = await tx.productionOrder.findUnique({ where: { id: v.replacesOrderId }, select: { productionBatchId: true, status: true, revision: true, orderRef: true } });
        if (!prev || prev.productionBatchId !== batch.id) throw new ProductionError("La orden que se reemplaza no es de este lote.");
        if (prev.status !== "CANCELLED") throw new ProductionError(`La orden ${prev.orderRef} sigue vigente: cancélala antes de reemplazarla.`);
        if (prev.revision >= 99) throw new ProductionError("La orden alcanzó el máximo de revisiones.");
        revision = prev.revision + 1;
      }
      // El identificador incluye el segundo de emisión: si ya existe se espera al siguiente. Se hace ANTES de bloquear chapitas y
      // unidades para no frenar nunca la activación de un cliente.
      let issuedAt = new Date();
      while (await tx.productionOrder.count({ where: { orderRef: orderIdFor(batch.ref, issuedAt.toISOString(), revision) } })) {
        await new Promise(r => setTimeout(r, 1005 - issuedAt.getMilliseconds()));
        issuedAt = new Date();
      }

      await tx.$queryRaw`SELECT "id" FROM "PetTag" WHERE "batchId" = ${batch.petTagBatchId} ORDER BY "id" FOR SHARE`;
      await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "batchId" = ${batch.id} ORDER BY "serial" FOR UPDATE`;
      await tx.$queryRaw`SELECT "id" FROM "ProductSku" WHERE "id" IN (SELECT "skuId" FROM "ProductUnit" WHERE "batchId" = ${batch.id}) ORDER BY "id" FOR SHARE`;

      // Desde aquí el estado leído no puede cambiar hasta confirmar.
      const snapshot = (await getOrderSnapshot(batch.id, tx))!;
      const evaluation = evaluateSelection(snapshot, v.selection);
      const gate = await getOrderGate(batch.id, tx);
      const blockers = commercialBlockers(snapshot, gate, evaluation, v.print, v.qrMmBySku);
      if (blockers.length) throw new ProductionError("La orden no puede emitirse.", blockers);
      if ((await reviewToken(snapshot, evaluation, v.qrMmBySku)) !== input.reviewed)
        throw new ProductionError("El lote o la ficha de un SKU cambió desde que revisaste la orden. Actualiza la página y vuelve a revisarla.");

      const { order } = await buildOrder({ snapshot, selection: v.selection, print: v.print, qrMmBySku: v.qrMmBySku, issuedAt: issuedAt.toISOString(), revision, manufacturer: v.supplier, notes: v.notes });
      // El nombre del lote y las fichas también llegan a los archivos: se revisan aunque se hayan creado antes de esta regla.
      await assertNoPrivateCode(tx, { "Nombre del lote": order.batch.label,
        ...Object.fromEntries(order.skus.map(s => [`Ficha de ${s.sku}`, [s.sku, s.name, s.material, s.chipModel].filter(Boolean).join(" | ")])) });
      const orderText = serializeOrder(order);
      // Lo que se guarda debe poder leerse y verificarse después con las mismas reglas (incluye el rechazo de datos privados).
      const check = await parseOrder(orderText, { approvedSha256: order.sha256, expectedRef: snapshot.batch.ref });
      if (!check.ok) throw new ProductionError("La orden generada no supera su propia verificación.", check.errors);

      const row = await tx.productionOrder.create({ data: { orderRef: order.orderId, requestKey: v.requestKey, requestSha256: v.requestSha256, productionBatchId: batch.id,
        revision, replacesOrderId: v.replacesOrderId, demo: order.demo, supplier: v.supplier, issuedAt, issuedByUserId: input.actorUserId, totalUnits: order.totalUnits,
        sha256: order.sha256, orderText } });
      if (hooks.afterOrder) await hooks.afterOrder(tx);
      const unitBySerial = new Map((await tx.productUnit.findMany({ where: { batchId: batch.id }, select: { id: true, serial: true, skuId: true } })).map(u => [u.serial, u]));
      await tx.productionOrderUnit.createMany({ data: order.units.map(u => {
        const p = unitBySerial.get(u.serial)!;
        return { orderId: row.id, unitId: p.id, serial: u.serial, skuId: p.skuId!, committedUnitId: p.id };
      }) });
      await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_ORDER_ISSUE", entityType: "ProductionOrder", entityId: row.id,
        metadata: JSON.stringify({ orderRef: row.orderRef, ref: snapshot.batch.ref, batchId: batch.id, revision, replacesOrderId: v.replacesOrderId, demo: row.demo, supplier: v.supplier,
          totalUnits: row.totalUnits, sha256: row.sha256, skus: order.skus.map(s => ({ sku: s.sku, quantity: s.quantity, qrMm: s.qrMm, serials: s.serials })) }) } });
      if (hooks.beforeCommit) await hooks.beforeCommit(tx);
      return { status: "issued" as const, id: row.id, orderRef: row.orderRef, totalUnits: row.totalUnits, sha256: row.sha256, cancelled: false };
    }, { timeout: 60_000, maxWait: 30_000 });
  } catch (e) {
    if (e instanceof OrderError) throw new ProductionError(e.message, e.issues);
    if (!isUnique(e)) throw e;
    // Última barrera de la base: la misma solicitud ganó en paralelo, o la unidad ya quedó comprometida.
    const won = await existingOrder(db, v.requestKey, v.requestSha256);
    if (won) return won;
    throw new ProductionError("Alguna unidad quedó comprometida en otra orden vigente. No se emitió nada: actualiza la página.");
  }
}

/** ¿Esta solicitud ya emitió una orden? Para recuperarse de una recarga o pérdida de conexión. Solo lectura. */
export async function findOrderByRequestKey(requestKey: string, db: Db = prisma) {
  const key = String(requestKey ?? "").toLowerCase();
  if (!UUID_RE.test(key)) throw new ProductionError("Solicitud inválida.");
  return db.productionOrder.findUnique({ where: { requestKey: key }, select: { id: true, orderRef: true } });
}

// ─── Consulta ──────────────────────────────────────────────────────────────────────────────────────────────

export type OrderFilter = { batchId?: string; status?: "ISSUED" | "CANCELLED"; page?: number };
export const ORDERS_PER_PAGE = 50;

export async function listOrders(filter: OrderFilter = {}, db: Db = prisma) {
  const where: Prisma.ProductionOrderWhereInput = { productionBatchId: filter.batchId, status: filter.status };
  const page = Math.max(1, Math.floor(filter.page ?? 1));
  const total = await db.productionOrder.count({ where });
  const rows = await db.productionOrder.findMany({ where, orderBy: [{ issuedAt: "desc" }, { id: "desc" }], skip: (page - 1) * ORDERS_PER_PAGE, take: ORDERS_PER_PAGE,
    select: { id: true, orderRef: true, status: true, demo: true, supplier: true, issuedAt: true, revision: true, totalUnits: true, productionBatch: { select: { id: true, ref: true } } } });
  const held = new Map((await db.productionOrderUnit.groupBy({ by: ["orderId"], where: { orderId: { in: rows.filter(r => r.status === "CANCELLED").map(r => r.id) }, committedUnitId: { not: null } }, _count: { _all: true } })).map(h => [h.orderId, h._count._all]));
  const groups = await db.productionOrderUnit.groupBy({ by: ["orderId", "skuId"], where: { orderId: { in: rows.map(r => r.id) } }, _count: { _all: true } });
  const codes = new Map((await db.productSku.findMany({ where: { id: { in: [...new Set(groups.map(g => g.skuId))] } }, select: { id: true, sku: true } })).map(s => [s.id, s.sku]));
  return {
    total, page, pages: Math.max(1, Math.ceil(total / ORDERS_PER_PAGE)),
    orders: rows.map(r => ({ id: r.id, orderRef: r.orderRef, status: r.status, demo: r.demo, supplier: r.supplier, issuedAt: r.issuedAt.toISOString(), revision: r.revision,
      totalUnits: r.totalUnits, held: held.get(r.id) ?? 0, batchId: r.productionBatch.id, batchRef: r.productionBatch.ref,
      skus: groups.filter(g => g.orderId === r.id).map(g => ({ sku: codes.get(g.skuId)!, quantity: g._count._all })).sort((a, b) => (a.sku < b.sku ? -1 : 1)) })),
  };
}

/** Números con evidencia de que su pieza existe: ya se programó o un cliente la activó. */
async function existingPieces(db: Db | Tx, orderId: string, serials?: number[]) {
  const rows = await db.productionOrderUnit.findMany({ where: { orderId, ...(serials ? { serial: { in: serials } } : {}),
    unit: { OR: [{ productionStatus: { not: "REGISTERED" } }, { petTag: { status: { in: ["ACTIVE", "SUSPENDED", "REPLACED"] } } }] } }, select: { serial: true } });
  return rows.map(r => r.serial);
}

/** Motivos que impiden cancelar: hay evidencia de que las piezas ya existen. */
export async function cancelBlockers(db: Db | Tx, o: { id: string; productionBatchId: string; issuedAt: Date }) {
  const advanced = await existingPieces(db, o.id);
  const batch = await db.productionBatch.findUniqueOrThrow({ where: { id: o.productionBatchId },
    select: { status: true, receptions: { where: { receivedAt: { gte: o.issuedAt }, receivedQuantity: { gt: 0 } }, select: { id: true }, take: 1 } } });
  const out: string[] = [];
  if (advanced.length) out.push(`Unidades ya programadas, en control de calidad o activadas: ${compressSerials(advanced)}.`);
  if (batch.receptions.length || batch.status === "RECEIVED" || batch.status === "CLOSED") out.push("Ya se registró una recepción de piezas de este lote después de emitir la orden.");
  return out;
}

/** Diferencias con el catálogo y el lote actuales. El avance normal (programación, activación) no es una diferencia. */
function changesSinceIssue(order: ManufacturingOrder, snap: OrderSnapshot) {
  const c = compareOrderWithSnapshot(order, { ...snap, demo: order.demo,
    units: snap.units.map(u => ({ ...u, productionStatus: "REGISTERED", sourceStatus: u.sourceStatus === "RETIRED" ? "RETIRED" : "UNASSIGNED" })) });
  return [...c.errors, ...c.physical, ...c.warnings].map(i => i.message);
}

/** La orden histórica, o null si no coincide con su huella: nunca se entrega un archivo alterado. */
async function readStoredOrder(orderText: string, sha256: string, expectedRef: string): Promise<ManufacturingOrder | null> {
  const parsed = await parseOrder(orderText, { approvedSha256: sha256, expectedRef });
  return parsed.ok && serializeOrder(parsed.order) === orderText ? parsed.order : null;
}

export async function getOrder(id: string, db: Db = prisma) {
  const o = await db.productionOrder.findUnique({ where: { id }, include: { productionBatch: { select: { ref: true } }, replacesOrder: { select: { id: true, orderRef: true } },
    replacedBy: { select: { id: true, orderRef: true }, orderBy: { issuedAt: "asc" } }, physicalChecks: { orderBy: { createdAt: "asc" } },
    units: { where: { committedUnitId: { not: null } }, select: { serial: true }, orderBy: { serial: "asc" } } } });
  if (!o) return null;
  const order = await readStoredOrder(o.orderText, o.sha256, o.productionBatch.ref);
  const audit = await db.adminAuditLog.findMany({ where: { entityType: "ProductionOrder", entityId: id }, orderBy: { createdAt: "asc" }, select: { id: true, action: true, actorUserId: true, createdAt: true, metadata: true } });
  const actors = new Map((await db.user.findMany({ where: { id: { in: [...new Set(audit.map(a => a.actorUserId))] } }, select: { id: true, email: true } })).map(u => [u.id, u.email]));
  const progress = await db.productUnit.groupBy({ by: ["productionStatus"], where: { orderUnits: { some: { orderId: id } } }, _count: { _all: true } });
  const snapshot = await getOrderSnapshot(o.productionBatchId, db);
  return {
    id: o.id, orderRef: o.orderRef, status: o.status, batchId: o.productionBatchId, batchRef: o.productionBatch.ref, sha256: o.sha256, supplier: o.supplier,
    handedOffAt: o.handedOffAt?.toISOString() ?? null, heldSerials: o.status === "CANCELLED" ? o.units.map(u => u.serial) : [],
    physicalChecks: o.physicalChecks.map(c => ({ id: c.id, serials: c.serials, detail: c.detail, at: c.createdAt.toISOString() })),
    cancelledAt: o.cancelledAt?.toISOString() ?? null, cancelReason: o.cancelReason, replaces: o.replacesOrder, replacedBy: o.replacedBy,
    order, progress: progress.map(p => ({ status: p.productionStatus as string, count: p._count._all })),
    changes: order && snapshot ? changesSinceIssue(order, snapshot) : [],
    cancelBlockers: o.status === "ISSUED" ? await cancelBlockers(db, o) : [],
    history: audit.map(a => ({ id: a.id, action: a.action, actor: actors.get(a.actorUserId) ?? a.actorUserId, at: a.createdAt.toISOString(),
      packageSha256: a.action === "PRODUCTION_ORDER_PACKAGE" ? (JSON.parse(a.metadata ?? "{}").package?.sha256 as string) ?? null : null })),
  };
}
export type OrderDetail = NonNullable<Awaited<ReturnType<typeof getOrder>>>;

// ─── Entrega al proveedor ──────────────────────────────────────────────────────────────────────────────────

/**
 * Registra, antes de la primera descarga, que los archivos salieron hacia el proveedor. Desde entonces no puede suponerse que las
 * piezas no existen. Idempotente. Una orden cancelada no cambia: sus copias se descargan marcadas como canceladas.
 */
export async function registerHandoff(input: { id: string; actorUserId: string; /** E1.8: exige orden vigente y deja constancia de ESTE archivo. */ package?: { filename: string; sha256: string; bytes: number } }, db: Db = prisma, hooks: OrderHooks = {}) {
  const ref = await db.productionOrder.findUnique({ where: { id: input.id }, select: { productionBatchId: true } });
  if (!ref) throw new ProductionError("Orden no encontrada.");
  return db.$transaction(async tx => {
    await lockBatch(tx, ref.productionBatchId); // serializa con la cancelación
    const o = await tx.productionOrder.findUniqueOrThrow({ where: { id: input.id }, select: { id: true, orderRef: true, status: true, handedOffAt: true, sha256: true, productionBatchId: true } });
    if (input.package && o.status !== "ISSUED") throw new ProductionError("La orden está cancelada: no se entregan paquetes de fabricación.");
    if (o.status === "ISSUED") await assertBatchNotRetired(o.productionBatchId, tx); // E1.9: nada más sale hacia el proveedor
    if (o.status === "ISSUED" && !o.handedOffAt) {
      await tx.productionOrder.update({ where: { id: o.id }, data: { handedOffAt: new Date(), handedOffByUserId: input.actorUserId } });
      await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_ORDER_HANDOFF", entityType: "ProductionOrder", entityId: o.id,
        metadata: JSON.stringify({ orderRef: o.orderRef, batchId: o.productionBatchId, sha256: o.sha256 }) } });
    }
    if (input.package) await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_ORDER_PACKAGE", entityType: "ProductionOrder", entityId: o.id,
      metadata: JSON.stringify({ orderRef: o.orderRef, batchId: o.productionBatchId, orderSha256: o.sha256, package: input.package }) } });
    if (hooks.beforeCommit) await hooks.beforeCommit(tx);
    return { cancelled: o.status === "CANCELLED" };
  }, { timeout: 60_000, maxWait: 30_000 });
}

/**
 * E1.8 — paquete ZIP para el proveedor. Solo de una orden VIGENTE cuya instantánea conserva su huella. Se arma en el servidor y se
 * entrega únicamente después de registrar la entrega y la huella del archivo; si la orden se cancela entretanto, no se entrega.
 */
export async function releaseOrderPackage(input: { id: string; actorUserId: string }, db: Db = prisma, hooks: OrderHooks = {}) {
  const o = await db.productionOrder.findUnique({ where: { id: input.id }, select: { status: true, orderText: true, sha256: true, productionBatch: { select: { ref: true } } } });
  if (!o) throw new ProductionError("Orden no encontrada.");
  if (o.status !== "ISSUED") throw new ProductionError("La orden está cancelada: no se entregan paquetes de fabricación.");
  const order = await readStoredOrder(o.orderText, o.sha256, o.productionBatch.ref);
  if (!order) throw new ProductionError("La orden guardada no coincide con su huella. No se entrega ningún archivo.");
  await assertNoPrivateCode(db, { Proveedor: order.manufacturer, Observaciones: order.notes, "Nombre del lote": order.batch.label,
    ...Object.fromEntries(order.skus.map(s => [`Ficha de ${s.sku}`, [s.sku, s.name, s.material, s.chipModel].filter(Boolean).join(" | ")])) });
  const pack = await buildOrderPackage(order);
  // El servidor no puede responder más de 4,5 MB (1.000 unidades ocupan ~1,3 MB): no se registra una entrega que no llegaría.
  if (pack.bytes.length > 4_000_000) throw new ProductionError("El paquete supera el tamaño que puede descargarse. Emite órdenes con menos unidades.");
  await registerHandoff({ ...input, package: { filename: pack.filename, sha256: pack.sha256, bytes: pack.bytes.length } }, db, hooks);
  return pack;
}

// ─── Cancelación y verificación física ─────────────────────────────────────────────────────────────────────

const requiredText = (v: unknown, what: string) => {
  const s = cleanText(v);
  if (s.length < CANCEL_REASON_MIN || s.length > CANCEL_REASON_MAX) throw new ProductionError(`Indica ${what} (${CANCEL_REASON_MIN} a ${CANCEL_REASON_MAX} caracteres).`);
  return s;
};
const lockOrderUnits = (tx: Tx, orderId: string) => tx.$queryRaw`
  SELECT u."id" FROM "ProductUnit" u JOIN "ProductionOrderUnit" x ON x."unitId" = u."id" WHERE x."orderId" = ${orderId} ORDER BY u."serial" FOR UPDATE OF u`;

/**
 * Cancela una orden vigente. Exige motivo, la referencia escrita y la confirmación correspondiente:
 *  - sin entregar: las piezas no pueden existir; sus unidades se liberan de inmediato;
 *  - ya entregada: las unidades quedan RETENIDAS y solo una verificación física las libera (verifyPhysicalAbsence).
 * No se cancela si hay evidencia de piezas existentes. Idempotente: repetirla no cambia nada ni vuelve a auditar.
 */
export async function cancelOrder(input: { id: string; confirmRef: string; reason: string; confirmed: boolean; /** Lo que mostraba la pantalla. */ handedOff: boolean; actorUserId: string }, db: Db = prisma, hooks: OrderHooks = {}) {
  const reason = requiredText(input.reason, "el motivo de la cancelación");
  if (input.confirmed !== true) throw new ProductionError(input.handedOff ? "Confirma que el proveedor fue avisado de detener la fabricación." : "Confirma que la orden no se envió a ningún proveedor.");
  const ref = await db.productionOrder.findUnique({ where: { id: input.id }, select: { productionBatchId: true, orderRef: true } });
  if (!ref) throw new ProductionError("Orden no encontrada.");
  if (cleanText(input.confirmRef).toUpperCase() !== ref.orderRef) throw new ProductionError("La referencia escrita no coincide con la de la orden. No se canceló nada.");
  await assertNoPrivateCode(db, { Motivo: reason });
  return db.$transaction(async tx => {
    await lockBatch(tx, ref.productionBatchId);
    await lockOrderUnits(tx, input.id);
    const o = await tx.productionOrder.findUniqueOrThrow({ where: { id: input.id }, select: { id: true, orderRef: true, status: true, productionBatchId: true, issuedAt: true, sha256: true, handedOffAt: true, totalUnits: true } });
    if (o.status === "CANCELLED") return { orderRef: o.orderRef, released: 0, held: 0, alreadyCancelled: true };
    if (!!o.handedOffAt !== (input.handedOff === true)) throw new ProductionError("Los archivos de la orden se descargaron mientras la cancelabas. Actualiza la página y vuelve a revisarla.");
    const blockers = await cancelBlockers(tx, o);
    if (blockers.length) throw new ProductionError("La orden ya no puede cancelarse.", blockers.map(message => ({ message })));
    await tx.productionOrder.update({ where: { id: o.id }, data: { status: "CANCELLED", cancelledAt: new Date(), cancelledByUserId: input.actorUserId, cancelReason: reason } });
    const released = o.handedOffAt ? 0 : (await tx.productionOrderUnit.updateMany({ where: { orderId: o.id }, data: { committedUnitId: null } })).count;
    const held = o.totalUnits - released;
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_ORDER_CANCEL", entityType: "ProductionOrder", entityId: o.id,
      metadata: JSON.stringify({ orderRef: o.orderRef, batchId: o.productionBatchId, sha256: o.sha256, handedOff: !!o.handedOffAt, released, held, reason }) } });
    if (hooks.beforeCommit) await hooks.beforeCommit(tx);
    return { orderRef: o.orderRef, released, held, alreadyCancelled: false };
  }, { timeout: 60_000, maxWait: 30_000 });
}

/**
 * Libera unidades retenidas tras verificar físicamente, número por número, que su pieza NO existe (no se fabricó o se destruyó).
 * Las que sí existen no se incluyen y siguen retenidas. Rechaza toda la operación si alguna tiene evidencia de existir.
 */
export async function verifyPhysicalAbsence(input: { id: string; confirmRef: string; serials: number[]; detail: string; confirmed: boolean; actorUserId: string }, db: Db = prisma, hooks: OrderHooks = {}) {
  const detail = requiredText(input.detail, "cómo se verificó");
  if (input.confirmed !== true) throw new ProductionError("Confirma que verificaste que esas piezas no existen.");
  const serials = [...new Set(Array.isArray(input.serials) ? input.serials : [])].sort((a, b) => a - b);
  if (!serials.length || serials.length > 5000 || serials.some(n => !Number.isSafeInteger(n) || n < 1)) throw new ProductionError("Indica los números verificados.");
  const ref = await db.productionOrder.findUnique({ where: { id: input.id }, select: { productionBatchId: true, orderRef: true } });
  if (!ref) throw new ProductionError("Orden no encontrada.");
  if (cleanText(input.confirmRef).toUpperCase() !== ref.orderRef) throw new ProductionError("La referencia escrita no coincide con la de la orden. No se liberó nada.");
  await assertNoPrivateCode(db, { Verificación: detail });
  return db.$transaction(async tx => {
    const [batch] = await lockBatch(tx, ref.productionBatchId);
    await lockOrderUnits(tx, input.id);
    const held = new Set((await tx.productionOrderUnit.findMany({ where: { orderId: input.id, committedUnitId: { not: null }, order: { status: "CANCELLED" } }, select: { serial: true } })).map(u => u.serial));
    const notHeld = serials.filter(n => !held.has(n));
    if (notHeld.length) throw new ProductionError(`Estos números no están retenidos por la orden: ${compressSerials(notHeld)}. No se liberó nada.`);
    const exist = await existingPieces(tx, input.id, serials);
    if (exist.length) throw new ProductionError(`Hay registro de que estas piezas existen (programadas o activadas): ${compressSerials(exist)}. No se liberó nada.`);
    const { status } = await tx.productionBatch.findUniqueOrThrow({ where: { id: batch.id }, select: { status: true } });
    if (status === "RECEIVED" || status === "CLOSED") throw new ProductionError("El lote se recibió completo: todas sus piezas existen. No se liberó nada.");
    const check = await tx.productionOrderPhysicalCheck.create({ data: { orderId: input.id, serials: compressSerials(serials), detail, actorUserId: input.actorUserId } });
    const { count } = await tx.productionOrderUnit.updateMany({ where: { orderId: input.id, serial: { in: serials } }, data: { committedUnitId: null, physicalCheckId: check.id } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_ORDER_PHYSICAL_CHECK", entityType: "ProductionOrder", entityId: input.id,
      metadata: JSON.stringify({ orderRef: ref.orderRef, batchId: ref.productionBatchId, checkId: check.id, released: count, serials: check.serials, stillHeld: held.size - count, detail }) } });
    if (hooks.beforeCommit) await hooks.beforeCommit(tx);
    return { orderRef: ref.orderRef, released: count, held: held.size - count };
  }, { timeout: 60_000, maxWait: 30_000 });
}
