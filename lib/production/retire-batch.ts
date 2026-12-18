// SmartNFC Core · E1.9 — retiro definitivo de un lote registrado en Core (p. ej., porque se perdió su archivo privado).
//
// Los códigos privados NUNCA se regeneran: el lote se retira completo y se crea otro con identidades nuevas. El retiro:
//  · pasa sus chapitas a RETIRED (terminal) y anula sus códigos privados: una chapita o tarjeta que aparezca después no activa;
//  · conserva lote, números, SKU, códigos públicos (nunca se reutilizan), órdenes, tarjetas, intentos e historial;
//  · es todo o nada, idempotente y auditado (lote Core, lote Pet y cada chapita).
// Se bloquea si hay chapitas en uso, registros de clientes en curso, unidades en proceso en la estación, o una orden que todavía
// puede cancelarse (primero se cancela, para detener al proveedor). Una orden cuyas piezas ya existen queda como historia.
//
// Orden de bloqueo (el de orders.ts): ProductionBatch → PetTag (por id) → ProductUnit (por número).
import { Prisma, type PetTagBatchKind, type PetTagStatus, type PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { applyBatchRetirement, checkBatchRetirement } from "../pet/inventory";
import { ProductionError } from "./identity";
import { cancelBlockers, lockBatch } from "./orders";
import { assertNoPrivateCode } from "./private-text";
import { RETIRE_CAUSES, RETIRE_TEXT_MAX, RETIRE_TEXT_MIN, type CoreRetireInput, type CoreRetirePreview } from "./retire-rules";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
type Tag = { id: string; publicCode: string; status: PetTagStatus };
type PetBatch = { id: string; label: string; kind: PetTagBatchKind; quantity: number; createdAt: Date };
const LOCKS = { timeout: 60_000, maxWait: 30_000 };
const text = (v: unknown, what: string) => {
  const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (s.length < RETIRE_TEXT_MIN || s.length > RETIRE_TEXT_MAX) throw new ProductionError(`${what} (${RETIRE_TEXT_MIN} a ${RETIRE_TEXT_MAX} caracteres).`);
  return s;
};

async function inspect(tx: Db | Tx, batchId: string, tags?: Tag[]): Promise<{ preview: CoreRetirePreview; batch: PetBatch; tags: Tag[]; check: Awaited<ReturnType<typeof checkBatchRetirement>> }> {
  const b = await tx.productionBatch.findUnique({ where: { id: batchId }, select: { id: true, ref: true, label: true, unitCount: true, status: true,
    petTagBatch: { select: { id: true, label: true, kind: true, quantity: true, createdAt: true } }, receptions: { select: { receivedQuantity: true } } } });
  if (!b) throw new ProductionError("Lote de fabricación no encontrado.");
  if (!b.petTagBatch) throw new ProductionError("El lote no tiene un lote de chapitas de origen.");
  const list = tags ?? await tx.petTag.findMany({ where: { batchId: b.petTagBatch.id }, select: { id: true, publicCode: true, status: true } });
  const check = await checkBatchRetirement(tx, b.petTagBatch, list, { fromCore: true });
  const now = new Date();
  const live = { closedAt: null, simulated: false, expiresAt: { gt: now }, session: { closedAt: null, expiresAt: { gt: now } } };
  const [units, states, cards, qc, rec, orders] = await Promise.all([
    tx.productUnit.count({ where: { batchId } }),
    tx.productUnit.groupBy({ by: ["productionStatus"], where: { batchId }, _count: { _all: true } }),
    tx.productActivationCard.count({ where: { unit: { batchId }, status: "ACTIVE" } }),
    tx.productQcAttempt.count({ where: { batchId, ...live } }),
    tx.productReconcileAttempt.count({ where: { batchId, ...live } }),
    tx.productionOrder.findMany({ where: { productionBatchId: batchId }, orderBy: { issuedAt: "asc" },
      select: { id: true, orderRef: true, status: true, handedOffAt: true, issuedAt: true, productionBatchId: true } }),
  ]);
  const count = (s: string) => states.find(r => r.productionStatus === s)?._count._all ?? 0;
  const physical = { handedOffOrders: orders.filter(o => o.handedOffAt).map(o => o.orderRef), receivedPieces: b.receptions.reduce((n, r) => Math.max(n, r.receivedQuantity), 0),
    advancedUnits: b.unitCount - count("REGISTERED"), reconciledUnits: count("RECONCILED"), activeCards: cards };

  const blockers = [...check.blockers];
  if (units !== b.unitCount || units !== list.length) blockers.push(`El lote declara ${b.unitCount} unidades, tiene ${units} registradas y ${list.length} chapitas. Un lote inconsistente se revisa antes de retirarlo.`);
  if (check.ref !== b.ref) blockers.push("La referencia del lote de fabricación no coincide con la de su lote de chapitas.");
  if (qc + rec) blockers.push(`${qc + rec} unidad(es) están en proceso en la estación: termina o cierra la sesión antes de retirar el lote.`);
  const warnings: string[] = [];
  for (const o of orders.filter(x => x.status === "ISSUED")) {
    if ((await cancelBlockers(tx, o)).length) warnings.push(`La orden ${o.orderRef} queda en el historial: sus piezas ya existen y no puede cancelarse. No se volverán a entregar sus archivos.`);
    else blockers.push(`La orden ${o.orderRef} está vigente: cancélala primero${o.handedOffAt ? " y avisa al proveedor que detenga la fabricación" : ""}.`);
  }
  if (physical.activeCards) warnings.push(`El lote tiene ${physical.activeCards} tarjeta(s) de activación registradas. Si el archivo privado solo se perdió y nadie ajeno pudo verlo, las tarjetas impresas siguen sirviendo y NO hace falta retirar el lote: solo no podrás imprimir reposiciones. Si alguien pudo verlo o copiarlo, esas tarjetas NO son seguras: detén el despacho y retira el lote.`);
  if (physical.reconciledUnits) warnings.push(`${physical.reconciledUnits} unidad(es) están conciliadas y pudieron venderse. Una chapita vendida y todavía sin activar dejaría de poder activarse.`);
  return { batch: b.petTagBatch, tags: list, check, preview: { batchId: b.id, ref: b.ref, label: b.label, total: list.length, toRetire: check.toRetire, previouslyRetired: check.byStatus.RETIRED,
    alreadyRetired: check.alreadyRetired, physical, needsPieces: physical.handedOffOrders.length + physical.receivedPieces + physical.advancedUnits + physical.activeCards > 0,
    blockers: check.alreadyRetired ? [] : blockers, warnings: check.alreadyRetired ? [] : warnings } };
}

/** Vista previa: no bloquea ni cambia nada. */
export const previewCoreBatchRetirement = async (batchId: string, db: Db = prisma) => (await inspect(db, batchId)).preview;

export async function retireCoreBatch(input: CoreRetireInput & { actorUserId: string }, db: Db = prisma) {
  if (!Object.hasOwn(RETIRE_CAUSES, String(input.cause))) throw new ProductionError("Indica la causa del retiro.");
  const reason = text(input.reason, "Explica el motivo");
  const pieces = String(input.pieces ?? "").trim() ? text(input.pieces, "Indica qué se hizo con las piezas y tarjetas") : null;
  if (input.understood !== true) throw new ProductionError("Confirma que entiendes que el retiro es definitivo.");
  if (input.cause === "PRIVATE_FILE_LOST" && input.searched !== true) throw new ProductionError("Confirma que buscaste el archivo privado en todas sus copias y respaldos.");
  // Pérdida ≠ exposición: un archivo en manos ajenas permite activar chapitas. Si no puede asegurarse, se registra como exposición.
  if (input.cause === "PRIVATE_FILE_LOST" && input.notExposed !== true) throw new ProductionError("Confirma que nadie ajeno pudo acceder al archivo privado. Si no puedes asegurarlo, elige la causa de archivo expuesto.");
  await assertNoPrivateCode(db, { Motivo: reason, Piezas: pieces });
  return db.$transaction(async tx => {
    const [locked] = await lockBatch(tx, input.batchId);
    if (!locked) throw new ProductionError("Lote de fabricación no encontrado.");
    // Una activación simultánea espera; si ganó, el retiro completo se rechaza. Con las unidades bloqueadas, la estación no abre intentos.
    const tags = await tx.$queryRaw<Tag[]>`SELECT "id", "publicCode", "status"::text AS "status" FROM "PetTag" WHERE "batchId" = ${locked.petTagBatchId} ORDER BY "id" FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "ProductUnit" WHERE "batchId" = ${locked.id} ORDER BY "serial" FOR UPDATE`;
    const { preview: p, batch, check } = await inspect(tx, locked.id, tags);
    if (String(input.confirmRef ?? "").trim().toUpperCase() !== p.ref) throw new ProductionError("La referencia escrita no coincide con la del lote. No se retiró nada.");
    if (input.confirmCount !== p.total) throw new ProductionError(`La cantidad confirmada no coincide: el lote tiene ${p.total} unidades. No se retiró nada.`);
    if (p.alreadyRetired) return { ref: p.ref, total: p.total, retired: 0, alreadyRetired: true };
    if (p.blockers.length) throw new ProductionError("El lote no puede retirarse. No se retiró nada.", p.blockers.map(message => ({ message })));
    if (p.needsPieces && !pieces) throw new ProductionError("Hay registro de piezas o tarjetas de este lote: indica qué se hizo con ellas. No se retiró nada.");
    if (p.physical.reconciledUnits && input.noneDelivered !== true)
      throw new ProductionError("Hay unidades conciliadas: confirma que ninguna se vendió ni se entregó. Si alguna se entregó, retira solo las demás, una por una, desde Mascotas. No se retiró nada.");
    if (p.previouslyRetired && input.confirmPartial !== true) throw new ProductionError(`El lote ya tiene ${p.previouslyRetired} unidad(es) retirada(s): confirma el retiro de las ${p.toRetire} restantes. No se retiró nada.`);
    const retired = await applyBatchRetirement(tx, batch, tags, check, reason, input.actorUserId);
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_BATCH_RETIRE", entityType: "ProductionBatch", entityId: locked.id,
      metadata: JSON.stringify({ ref: p.ref, petTagBatchId: batch.id, total: p.total, retired, previouslyRetired: p.previouslyRetired, cause: input.cause, reason, pieces,
        searched: input.searched === true, notExposed: input.cause === "PRIVATE_FILE_LOST" ? input.notExposed === true : null, noneDelivered: p.physical.reconciledUnits ? input.noneDelivered === true : null, physical: p.physical }) } });
    return { ref: p.ref, total: p.total, retired, alreadyRetired: false };
  }, LOCKS);
}
