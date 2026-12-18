// SmartNFC Core · E1.9 — ¿el lote fue retirado? No hay un estado propio: un lote está retirado cuando TODAS sus identidades de
// origen (PetTag) están en RETIRED, un estado terminal. Así no puede haber contradicción entre Core y la solución de origen.
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { ProductionError } from "./identity";

type Db = PrismaClient | Prisma.TransactionClient;
export const BATCH_RETIRED = "El lote fue retirado definitivamente: sus piezas no se fabrican, reciben, programan, concilian ni embalan.";

/** De los lotes indicados (o de todos), los que están completamente retirados. */
export async function retiredBatchIds(ids: string[] | null = null, db: Db = prisma): Promise<Set<string>> {
  const scope = ids ? { batchId: { in: ids } } : {};
  const [retired, alive] = await Promise.all([
    db.productUnit.groupBy({ by: ["batchId"], where: { ...scope, petTag: { status: "RETIRED" } }, _count: { _all: true } }),
    db.productUnit.groupBy({ by: ["batchId"], where: { ...scope, NOT: { petTag: { status: "RETIRED" } } }, _count: { _all: true } }),
  ]);
  const live = new Set(alive.map(r => r.batchId));
  return new Set(retired.map(r => r.batchId).filter(id => !live.has(id)));
}
export const isBatchRetired = async (batchId: string, db: Db = prisma) => (await retiredBatchIds([batchId], db)).has(batchId);
/** Rechaza la operación si el lote está retirado. */
export async function assertBatchNotRetired(batchId: string, db: Db = prisma) {
  if (await isBatchRetired(batchId, db)) throw new ProductionError(BATCH_RETIRED);
}
