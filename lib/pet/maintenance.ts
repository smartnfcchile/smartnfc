import type { PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { checkPetDatabaseIdentity } from "./db-guard";
import { PetError, SCAN_RETENTION_DAYS } from "./repo";
import { orphanPhotoKeys } from "./photos";
import { petPhotoStore, type PetPhotoStore } from "./photo-store";

// Mantenimiento SmartNFC Pet. Por defecto solo diagnostica (sin escribir). Con apply:
// - purga lecturas detalladas (PetScan) con más de SCAN_RETENTION_DAYS días;
// - conserva los agregados diarios (PetScanDaily), que se acumulan al registrar cada lectura;
// - elimina limitadores Pet vencidos según la política de lib/rateLimit.ts (registros de más de 24 h);
// - elimina solicitudes de registro Pet vencidas o usadas hace más de 24 h (minimización de datos);
// - borra archivos de fotos que ninguna mascota referencia (de más de 1 h);
// - elimina mensajes vencidos del buzón simulado del Preview (LabOutboxMessage).
// Antes de escribir exige la identidad verificada de la base (host, base y marcador exactos).
export const RATE_LIMIT_RETENTION_HOURS = 24;
type Env = Record<string, string | undefined>;

export async function petMaintenance(opts: { apply?: boolean; now?: Date; db?: PrismaClient; env?: Env; store?: PetPhotoStore | null } = {}) {
  const { apply = false, now = new Date(), db = prisma, env = process.env, store = petPhotoStore() } = opts;
  const orphans = await orphanPhotoKeys(now, db, store);
  const scanCutoff = new Date(+now - SCAN_RETENTION_DAYS * 86_400_000);
  const limiterCutoff = new Date(+now - RATE_LIMIT_RETENTION_HOURS * 3_600_000);
  const scanWhere = { createdAt: { lt: scanCutoff } };
  const limiterWhere = { action: { startsWith: "PET_" }, windowStart: { lt: limiterCutoff } };
  const signupWhere = { expiresAt: { lt: limiterCutoff } };
  const [scans, limiters, dailyRows, signups] = await Promise.all([db.petScan.count({ where: scanWhere }), db.publicRateLimit.count({ where: limiterWhere }), db.petScanDaily.count(), db.petSignupRequest.count({ where: signupWhere })]);
  const outboxWhere = { expiresAt: { lt: now } };
  const outbox = await db.labOutboxMessage.count({ where: outboxWhere });
  const base = { scanCutoff: scanCutoff.toISOString(), limiterCutoff: limiterCutoff.toISOString(), dailyRows };
  if (!apply) return { mode: "diagnostico" as const, ...base, scansToPurge: scans, limitersToPurge: limiters, signupRequestsToPurge: signups, orphanPhotosToPurge: orphans.length, outboxMessagesToPurge: outbox };

  const identity = await checkPetDatabaseIdentity(env, db);
  if (!identity.ok) throw new PetError(`Base Pet no verificada (${identity.reason}). No se modificó nada.`);
  const [purgedScans, purgedLimiters, purgedSignups, purgedOutbox] = await db.$transaction([db.petScan.deleteMany({ where: scanWhere }), db.publicRateLimit.deleteMany({ where: limiterWhere }), db.petSignupRequest.deleteMany({ where: signupWhere }), db.labOutboxMessage.deleteMany({ where: outboxWhere })]);
  for (const key of orphans) await store?.delete(key);
  return { mode: "aplicado" as const, ...base, purgedOrphanPhotos: orphans.length, purgedScans: purgedScans.count, purgedLimiters: purgedLimiters.count, purgedSignupRequests: purgedSignups.count, purgedOutboxMessages: purgedOutbox.count, dailyRowsAfter: await db.petScanDaily.count() };
}
