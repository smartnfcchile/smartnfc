// SmartNFC Core · E1.4 — REGISTRO de claves de tarjetas autorizadas (servidor). Sin secretos: solo keyId y huellas.
//
// Reglas al importar un manifiesto de tarjetas (las aplica importCardManifest dentro de su transacción):
//   · PRODUCTION: el keyId debe estar AUTORIZADO en este registro (no revocado). Si no, se rechaza.
//   · LAB: solo si el entorno lo habilita (CORE_ALLOW_LAB_CARD_KEYS=1, laboratorio y pruebas) Y la base NO tiene
//     ninguna clave de producción autorizada. Así, la base productiva rechaza tarjetas de laboratorio aunque una
//     variable de entorno quedara mal configurada.
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import type { CardDerivation } from "./activation-card";
import { parseKeyRegistration, type KeyRegistration } from "./card-key-registration";
import { ProductionError } from "./identity";
import { assertNoPrivateCode } from "./private-text";
import { sha256Hex } from "./pet-manifest";

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const fail = (m: string): never => { throw new ProductionError(m); };

/** Las claves de LABORATORIO solo se aceptan donde el entorno lo habilita expresamente (laboratorio y pruebas). */
export const labCardKeysAllowed = () => process.env.CORE_ALLOW_LAB_CARD_KEYS === "1";

/** Comprueba, dentro de la transacción de importación, que la clave del manifiesto puede usarse en esta base. */
export async function assertCardKeyAccepted(tx: Tx, d: CardDerivation) {
  if (d.keyPurpose === "LAB") {
    if (!labCardKeysAllowed()) fail("El manifiesto se generó con una clave de LABORATORIO: no se acepta en este entorno.");
    if (await tx.activationCardKeyAuthorization.count({ where: { status: "AUTHORIZED" } }))
      fail("El manifiesto se generó con una clave de LABORATORIO y esta base tiene una clave de producción autorizada: no se acepta.");
    return;
  }
  const k = await tx.activationCardKeyAuthorization.findUnique({ where: { keyId: d.keyId }, select: { status: true } });
  if (!k) fail(`La clave de tarjetas ${d.keyId} no está autorizada en SmartNFC: regístrala con su ceremonia (Producción → Claves de tarjetas) o usa la clave autorizada.`);
  if (k!.status !== "AUTHORIZED") fail(`La clave de tarjetas ${d.keyId} fue REVOCADA: sus manifiestos ya no se aceptan.`);
}

export type KeyView = { id: string; keyId: string; label: string; keyCreatedAt: string; status: "AUTHORIZED" | "REVOKED"; registrationSha256: string;
  backup1Sha256: string; backup2Sha256: string; ceremonyResponsible: string; ceremonyWitness: string | null; toolBuildSha256: string;
  authorizedAt: string; revokedAt: string | null; revokeReason: string | null; imports: number };

export async function listCardKeys(db: Db = prisma): Promise<KeyView[]> {
  const rows = await db.activationCardKeyAuthorization.findMany({ orderBy: { authorizedAt: "desc" } });
  const counts = await db.productActivationCardImport.groupBy({ by: ["keyId"], where: { keyId: { in: rows.map(r => r.keyId) } }, _count: { _all: true } });
  const n = new Map(counts.map(c => [c.keyId, c._count._all]));
  return rows.map(r => ({ id: r.id, keyId: r.keyId, label: r.label, keyCreatedAt: r.keyCreatedAt.toISOString(), status: r.status, registrationSha256: r.registrationSha256,
    backup1Sha256: r.backup1Sha256, backup2Sha256: r.backup2Sha256, ceremonyResponsible: r.ceremonyResponsible, ceremonyWitness: r.ceremonyWitness,
    toolBuildSha256: r.toolBuildSha256, authorizedAt: r.authorizedAt.toISOString(), revokedAt: r.revokedAt?.toISOString() ?? null, revokeReason: r.revokeReason, imports: n.get(r.keyId) ?? 0 }));
}

/** Vista previa del registro público (no escribe nada). */
export async function previewKeyRegistration(text: string, db: Db = prisma): Promise<{ registration: KeyRegistration; sha256: string; existing: "AUTHORIZED" | "REVOKED" | null }> {
  const p = parseKeyRegistration(text);
  if (!p.ok) fail(p.error);
  const r = (p as { ok: true; value: KeyRegistration }).value;
  if (r.purpose !== "PRODUCTION") fail("Ese registro es de una clave de LABORATORIO (práctica): en SmartNFC solo se autorizan claves de PRODUCCIÓN.");
  const existing = await db.activationCardKeyAuthorization.findUnique({ where: { keyId: r.keyId }, select: { status: true } });
  return { registration: r, sha256: await sha256Hex(text), existing: existing?.status ?? null };
}

/**
 * Autoriza la clave de PRODUCCIÓN de un registro público de ceremonia. Exige escribir el keyId exacto. Idempotente para el
 * mismo archivo; una clave revocada no se vuelve a autorizar. Auditado.
 */
export async function authorizeCardKey(input: { registrationText: string; confirmKeyId: string; actorUserId: string }, db: Db = prisma) {
  const { registration: r, sha256 } = await previewKeyRegistration(input.registrationText, db);
  if (String(input.confirmKeyId ?? "").trim().toLowerCase() !== r.keyId) fail("Escribe la huella de la clave (keyId) exacta para confirmar.");
  await assertNoPrivateCode(db, { Etiqueta: r.label, Responsable: r.ceremony.responsible, Testigo: r.ceremony.witness });
  try {
    return await db.$transaction(async tx => {
      const prev = await tx.activationCardKeyAuthorization.findUnique({ where: { keyId: r.keyId } });
      if (prev) {
        if (prev.status === "REVOKED") fail("Esa clave fue revocada: no se vuelve a autorizar. Realiza una ceremonia nueva.");
        if (prev.registrationSha256 !== sha256) fail("Esa clave ya está autorizada con otro registro de ceremonia.");
        return { id: prev.id, keyId: prev.keyId, alreadyAuthorized: true };
      }
      const row = await tx.activationCardKeyAuthorization.create({ data: { keyId: r.keyId, purpose: "PRODUCTION", label: r.label, keyCreatedAt: new Date(r.keyCreatedAt),
        registrationSha256: sha256, backup1Sha256: r.backups[0].fileSha256, backup2Sha256: r.backups[1].fileSha256, ceremonyResponsible: r.ceremony.responsible,
        ceremonyWitness: r.ceremony.witness || null, toolBuildSha256: r.ceremony.buildSha256, authorizedByUserId: input.actorUserId } });
      await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_CARD_KEY_AUTHORIZE", entityType: "ActivationCardKeyAuthorization", entityId: row.id,
        metadata: JSON.stringify({ keyId: r.keyId, label: r.label, registrationSha256: sha256, backups: r.backups.map(b => b.fileSha256), responsible: r.ceremony.responsible, witness: r.ceremony.witness || null }) } });
      return { id: row.id, keyId: row.keyId, alreadyAuthorized: false };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (e) {
    // Dos autorizaciones simultáneas del mismo keyId: la única fila gana; la otra se informa como ya autorizada.
    if (e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2002" || e.code === "P2034")) {
      const row = await db.activationCardKeyAuthorization.findUnique({ where: { keyId: r.keyId } });
      if (row && row.status === "AUTHORIZED" && row.registrationSha256 === sha256) return { id: row.id, keyId: row.keyId, alreadyAuthorized: true };
    }
    throw e;
  }
}

/** Revoca una clave (compromiso, pérdida de respaldos o rotación). Exige keyId exacto y motivo. Irreversible. Auditado. */
export async function revokeCardKey(input: { keyId: string; confirmKeyId: string; reason: string; actorUserId: string }, db: Db = prisma) {
  const keyId = String(input.keyId ?? "").trim().toLowerCase(), reason = String(input.reason ?? "").trim().slice(0, 300);
  if (!/^[0-9a-f]{16}$/.test(keyId)) fail("Clave inválida.");
  if (String(input.confirmKeyId ?? "").trim().toLowerCase() !== keyId) fail("Escribe la huella de la clave (keyId) exacta para confirmar la revocación.");
  if (reason.length < 10) fail("Indica el motivo de la revocación (mínimo 10 caracteres).");
  await assertNoPrivateCode(db, { Motivo: reason });
  return db.$transaction(async tx => {
    const n = await tx.activationCardKeyAuthorization.updateMany({ where: { keyId, status: "AUTHORIZED" },
      data: { status: "REVOKED", revokedAt: new Date(), revokedByUserId: input.actorUserId, revokeReason: reason } });
    if (n.count !== 1) fail("La clave no existe o ya estaba revocada.");
    const row = await tx.activationCardKeyAuthorization.findUniqueOrThrow({ where: { keyId } });
    await tx.adminAuditLog.create({ data: { actorUserId: input.actorUserId, action: "PRODUCTION_CARD_KEY_REVOKE", entityType: "ActivationCardKeyAuthorization", entityId: row.id,
      metadata: JSON.stringify({ keyId, reason }) } });
    return { keyId, revoked: true };
  });
}
