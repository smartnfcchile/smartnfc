// SmartNFC Core · E1.2 — liberación a fabricación de los lotes creados con el asistente.
// Un lote creado con el asistente (tiene ProductionBatchCreation) NO puede emitir su orden ni descargar archivos destinados
// a fabricación (orden, manifiesto, CSV público, QR) hasta que el propietario acredite que tiene el archivo privado
// ORIGINAL guardado (verificación local de su huella: PRODUCTION_BATCH_PRIVATE_FILE_CONFIRMED).
// Los lotes históricos (sin registro de creación del asistente) no se ven afectados.
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";

type Db = PrismaClient | Prisma.TransactionClient;
export const PRIVATE_FILE_CONFIRMED = "PRODUCTION_BATCH_PRIVATE_FILE_CONFIRMED";
export const manufacturingBlockedMessage = (ref: string) =>
  `Fabricación bloqueada: el lote ${ref} se creó con el asistente y todavía no se verificó su archivo privado. ` +
  "Verifícalo en Producción → Nuevo lote → Lotes creados recientemente antes de emitir la orden o descargar sus archivos.";

export async function isPrivateFileConfirmed(productionBatchId: string, db: Db = prisma) {
  return (await db.adminAuditLog.count({ where: { action: PRIVATE_FILE_CONFIRMED, entityType: "ProductionBatch", entityId: productionBatchId } })) > 0;
}

/** null si el lote puede ir a fabricación; si no, la referencia del lote bloqueado. */
export async function manufacturingBlock(where: { productionBatchId: string } | { petTagBatchId: string }, db: Db = prisma): Promise<{ ref: string } | null> {
  const c = "productionBatchId" in where
    ? await db.productionBatchCreation.findUnique({ where: { productionBatchId: where.productionBatchId }, select: { productionBatchId: true, productionBatch: { select: { ref: true } } } })
    : await db.productionBatchCreation.findFirst({ where: { productionBatch: { petTagBatchId: where.petTagBatchId } }, select: { productionBatchId: true, productionBatch: { select: { ref: true } } } });
  if (!c) return null; // lote histórico o importado: sin cambios
  return (await isPrivateFileConfirmed(c.productionBatchId, db)) ? null : { ref: c.productionBatch.ref };
}
