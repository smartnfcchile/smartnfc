import { Prisma, type PetScanSource, type PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { getCompanyEntitlements } from "../entitlements";
import { LAB_PET_PHOTOS } from "./panel-types";
import { keyFromPhotoUrl } from "./photo-store";
import { normalizeE164 } from "./contact-links";
import { ACTIVATION_CODE_LENGTH, PUBLIC_CODE_LENGTH, hashActivationCode, normalizeCode, randomCode } from "./codes";
import { PRIVATE_CODE_TEXT, findPrivateCode } from "./private-text";
import { isProductionDeployment } from "./flags";

// Capa de datos interna de SmartNFC Pet. El actor debe provenir de getCurrentUserContext()
// (sesión revalidada); nunca de datos enviados por el cliente. No exportar desde "use server".
export type PetActor = { userId: string; companyId: string };
type Db = PrismaClient;
type Tx = Prisma.TransactionClient;

export class PetError extends Error {}
export const SCAN_RETENTION_DAYS = 90;
// Contador global de fallos por chapita (C3, etapa 8.4). Ya NO bloquea la activación: el código privado correcto
// siempre se acepta. Al llegar a MAX_FAILED_CLAIMS fallos (de cualquier origen) la chapita entra en un periodo de
// "intentos anómalos" (15 → 30 → 60 minutos, acotado) durante el cual las acciones aplican límites estrictos por
// solicitante y se registra una anomalía deduplicada en la auditoría. Los fallos dentro del periodo no lo prolongan.
// La protección contra fuerza bruta la dan los límites por solicitante (IP, IP+chapita y cuenta) y la entropía
// del código privado (~2^77,7).
export const MAX_FAILED_CLAIMS = 10;
export const CLAIM_COOLDOWN_MINUTES = [15, 30, 60] as const;
export const claimCooldownMs = (lockCount: number) => CLAIM_COOLDOWN_MINUTES[Math.min(Math.max(0, lockCount), CLAIM_COOLDOWN_MINUTES.length - 1)] * 60_000;
export const isClaimCoolingDown = (t: { claimLockedUntil: Date | null }, now = new Date()) => !!t.claimLockedUntil && t.claimLockedUntil > now;

const text = (value: unknown, max: number, field: string, required = false) => {
  const v = typeof value === "string" ? value.trim() : "";
  if (required && !v) throw new PetError(`${field} es obligatorio.`);
  if (v.length > max) throw new PetError(`${field} supera ${max} caracteres.`);
  return v || null;
};
const list = (value: unknown, maxItems: number, maxLen: number) =>
  (Array.isArray(value) ? value : []).map(v => text(v, maxLen, "Elemento")).filter((v): v is string => !!v).slice(0, maxItems);

export type PetInput = { name: string; species: string; breed?: string; ageLabel?: string; traits?: string[]; approachTips?: string[] };
function cleanPet(input: Partial<PetInput>, partial: boolean) {
  const data: Prisma.PetUncheckedUpdateInput = {};
  if (!partial || input.name !== undefined) data.name = text(input.name, 60, "El nombre", true)!;
  if (!partial || input.species !== undefined) data.species = text(input.species, 30, "La especie", true)!;
  if (input.breed !== undefined) data.breed = text(input.breed, 60, "La raza");
  if (input.ageLabel !== undefined) data.ageLabel = text(input.ageLabel, 30, "La edad");
  if (input.traits !== undefined) data.traits = list(input.traits, 12, 60);
  if (input.approachTips !== undefined) data.approachTips = list(input.approachTips, 8, 160);
  return data;
}

async function assertTutor(tx: Tx, actor: PetActor) {
  const user = await tx.user.findFirst({
    where: { id: actor.userId, companyId: actor.companyId, isActive: true, status: "ACTIVE", company: { isActive: true, accountKind: "PERSONAL" } },
    select: { id: true },
  });
  if (!user) throw new PetError("No autorizado.");
}
// Serializa altas, activaciones y reposiciones de un mismo tenant (cupos y cadena de chapitas).
const lockTenant = (tx: Tx, companyId: string) => tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${"pet:" + companyId}))::text`;
const ownedPet = (tx: Tx, actor: PetActor, petId: string) =>
  tx.pet.findFirst({ where: { id: petId, companyId: actor.companyId, ownerUserId: actor.userId, archivedAt: null } });
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

async function assertPetSlot(tx: Tx, actor: PetActor, extraRights = 0) {
  const entitlements = await getCompanyEntitlements(actor.companyId, tx);
  const max = (entitlements.limits.MAX_PETS ?? 0) + extraRights;
  if (!extraRights && !entitlements.capabilities.includes("PET_PROFILES")) throw new PetError("Activa una chapita para crear perfiles de mascota.");
  const used = await tx.pet.count({ where: { companyId: actor.companyId, archivedAt: null } });
  if (used >= max) throw new PetError("Alcanzaste el máximo de mascotas de tu cuenta.");
}

export async function createPet(actor: PetActor, input: PetInput, db: Db = prisma) {
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    await lockTenant(tx, actor.companyId);
    await assertPetSlot(tx, actor);
    return tx.pet.create({ data: { ...(cleanPet(input, false) as Prisma.PetUncheckedCreateInput), companyId: actor.companyId, ownerUserId: actor.userId } });
  });
}

export async function listPets(actor: PetActor, db: Db = prisma) {
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    return tx.pet.findMany({
      where: { companyId: actor.companyId, ownerUserId: actor.userId, archivedAt: null },
      include: { contacts: { orderBy: { position: "asc" } }, tags: { where: { status: { in: ["ACTIVE", "SUSPENDED"] } } } },
      orderBy: { createdAt: "asc" },
    });
  });
}

export async function getPet(actor: PetActor, petId: string, db: Db = prisma) {
  return db.$transaction(async tx => { await assertTutor(tx, actor); return ownedPet(tx, actor, petId); });
}

async function updateOwnedPet(actor: PetActor, petId: string, data: Prisma.PetUncheckedUpdateManyInput, db: Db) {
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    const { count } = await tx.pet.updateMany({ where: { id: petId, companyId: actor.companyId, ownerUserId: actor.userId, archivedAt: null }, data });
    if (count !== 1) throw new PetError("Mascota no encontrada.");
  });
}

export type PetVisibility = { showBreed?: boolean; showAge?: boolean; showTraits?: boolean; showApproach?: boolean };
export function updatePet(actor: PetActor, petId: string, input: Partial<PetInput> & PetVisibility, db: Db = prisma) {
  const data = cleanPet(input, true) as Prisma.PetUncheckedUpdateManyInput;
  for (const key of ["showBreed", "showAge", "showTraits", "showApproach"] as const) if (typeof input[key] === "boolean") data[key] = input[key];
  return updateOwnedPet(actor, petId, data, db);
}

export function setLostMode(actor: PetActor, petId: string, lost: boolean, place?: string, db: Db = prisma) {
  return updateOwnedPet(actor, petId, lost
    ? { isLost: true, lostSince: new Date(), lostPlace: text(place, 120, "El lugar") }
    : { isLost: false, lostSince: null, lostPlace: null }, db);
}

// Fotos de prueba del laboratorio (rutas fijas) o fotos subidas (ruta interna o URL pública del Blob, ver photo-store.ts).
// Cambiar o quitar la foto bloquea la fila de la mascota y devuelve la URL anterior para borrar su archivo.
export async function replacePetPhoto(actor: PetActor, petId: string, photoUrl: string | null, db: Db = prisma) {
  if (photoUrl !== null && !(LAB_PET_PHOTOS as readonly string[]).includes(photoUrl) && !keyFromPhotoUrl(photoUrl))
    throw new PetError("Foto no permitida.");
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    const [pet] = await tx.$queryRaw<{ photoUrl: string | null }[]>`
      SELECT "photoUrl" FROM "Pet" WHERE id = ${petId} AND "companyId" = ${actor.companyId} AND "ownerUserId" = ${actor.userId} AND "archivedAt" IS NULL FOR UPDATE`;
    if (!pet) throw new PetError("Mascota no encontrada.");
    await tx.pet.update({ where: { id_companyId: { id: petId, companyId: actor.companyId } }, data: { photoUrl } });
    return { previous: pet.photoUrl };
  });
}
export function setPetPhoto(actor: PetActor, petId: string, photoUrl: string, db: Db = prisma) {
  if (!(LAB_PET_PHOTOS as readonly string[]).includes(photoUrl)) throw new PetError("Foto no permitida.");
  return replacePetPhoto(actor, petId, photoUrl, db);
}
// ¿Quién puede ver una foto subida? Cualquiera si su mascota tiene ficha pública activa; si no, solo su cuenta.
export async function photoAccess(photoUrl: string, viewerCompanyId: string | null, db: Db = prisma) {
  const pet = await db.pet.findFirst({ where: { photoUrl }, select: { companyId: true, archivedAt: true, company: { select: { isActive: true } },
    tags: { where: { status: "ACTIVE" }, select: { id: true }, take: 1 } } });
  if (!pet) return false;
  if (viewerCompanyId && viewerCompanyId === pet.companyId) return true;
  return !pet.archivedAt && pet.company.isActive && pet.tags.length > 0;
}

export type ContactInput = { name: string; relation?: string; phone: string; showPublic?: boolean; allowWhatsapp?: boolean; allowCall?: boolean; consentDeclared: boolean };
export async function addContact(actor: PetActor, petId: string, input: ContactInput, db: Db = prisma) {
  if (input.consentDeclared !== true) throw new PetError("Debes declarar el consentimiento del contacto.");
  const phone = normalizeE164(input.phone);
  if (!phone) throw new PetError("Teléfono inválido (formato internacional, ej.: +569…).");
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    const pet = await ownedPet(tx, actor, petId);
    if (!pet) throw new PetError("Mascota no encontrada.");
    const position = await tx.petContact.count({ where: { petId, companyId: actor.companyId } });
    return tx.petContact.create({ data: {
      petId, companyId: actor.companyId, name: text(input.name, 60, "El nombre", true)!, relation: text(input.relation, 40, "La relación"), phone,
      showPublic: !!input.showPublic, allowWhatsapp: !!input.allowWhatsapp, allowCall: !!input.allowCall,
      consent: "TUTOR_DECLARED", consentAt: new Date(), consentByUserId: actor.userId, position,
    } });
  });
}

async function updateOwnedContact(actor: PetActor, contactId: string, data: Prisma.PetContactUpdateManyMutationInput, db: Db) {
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    const { count } = await tx.petContact.updateMany({
      where: { id: contactId, companyId: actor.companyId, consentRevokedAt: null, pet: { ownerUserId: actor.userId, archivedAt: null } }, data,
    });
    if (count !== 1) throw new PetError("Contacto no encontrado.");
  });
}
export const setContactVisibility = (actor: PetActor, contactId: string, flags: { showPublic: boolean; allowWhatsapp: boolean; allowCall: boolean }, db: Db = prisma) =>
  updateOwnedContact(actor, contactId, { showPublic: !!flags.showPublic, allowWhatsapp: !!flags.allowWhatsapp, allowCall: !!flags.allowCall }, db);
export const revokeContactConsent = (actor: PetActor, contactId: string, db: Db = prisma) =>
  updateOwnedContact(actor, contactId, { consentRevokedAt: new Date(), showPublic: false, allowWhatsapp: false, allowCall: false }, db);

type ClaimableRow = { id: string; claimLockedUntil: Date | null; kind: "LAB" | "COMMERCIAL" | null };
// Reclamable = ambos códigos vigentes, sin asignar y, en producción, solo de un lote COMMERCIAL (las chapitas LAB o
// sin lote nunca se activan en producción). El periodo de intentos anómalos no impide el código correcto.
const claimable = (r: ClaimableRow | undefined): r is ClaimableRow =>
  !!r && (!isProductionDeployment() || r.kind === "COMMERCIAL");
// Bloquea una chapita reclamable: exige a la vez código público y código privado vigente.
// SmartNFC Core (P3c): si la unidad física de la chapita está en CUARENTENA porque su tarjeta de activación se
// extravió, el código privado impreso en esa tarjeta pudo quedar expuesto: la activación se rechaza con el mismo
// mensaje neutral de código inválido (no revela la cuarentena). Para que una activación simultánea no la eluda, se
// toma un bloqueo compartido sobre la unidad Core ANTES de consultar la cuarentena: el reporte de extravío
// (lib/production/reconcile.ts) bloquea esa misma fila en exclusiva, de modo que una de las dos operaciones espera a
// la otra y la consulta posterior ve la cuarentena ya confirmada. Chapitas sin unidad Core: sin cambios.
async function lockClaimableTag(tx: Tx, publicCode: string, activationHash: string) {
  const [row] = await tx.$queryRaw<ClaimableRow[]>`
    SELECT t.id, t."claimLockedUntil", b.kind::text AS kind FROM "PetTag" t LEFT JOIN "PetTagBatch" b ON b.id = t."batchId"
    WHERE t."publicCode" = ${publicCode} AND t."activationCodeHash" = ${activationHash} AND t.status = 'UNASSIGNED' FOR UPDATE OF t`;
  if (!claimable(row)) throw new PetError("Código de chapita inválido.");
  const [unit] = await tx.$queryRaw<{ id: string }[]>`SELECT u.id FROM "ProductUnit" u WHERE u."petTagId" = ${row.id} FOR SHARE`;
  if (unit) {
    const [q] = await tx.$queryRaw<{ id: string }[]>`
      SELECT q.id FROM "ProductCardQuarantine" q WHERE q."unitId" = ${unit.id} AND q."releasedAt" IS NULL LIMIT 1`;
    if (q) throw new PetError("Código de chapita inválido.");
  }
  return row.id;
}
export const PET_SYSTEM_ACTOR = "system:smartnfc-pet";
const ANOMALY_AUDIT_DEDUP_MS = 24 * 3_600_000;
// Registra un intento fallido sobre una chapita sin asignar. Fuera de un periodo anómalo suma el fallo y, al llegar
// al máximo, inicia el periodo (acotado), reinicia el conteo y audita la anomalía como máximo una vez cada 24 h.
async function countFailedClaim(db: Db, publicCode: string) {
  const now = new Date();
  await db.$transaction(async tx => {
    const [locked] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "PetTag" WHERE "publicCode" = ${publicCode} AND status = 'UNASSIGNED' FOR UPDATE`;
    if (!locked) return;
    const t = await tx.petTag.findUniqueOrThrow({ where: { id: locked.id }, select: { failedClaims: true, claimLockCount: true, claimLockedUntil: true } });
    if (isClaimCoolingDown(t, now)) return;
    const fails = t.failedClaims + 1;
    if (fails < MAX_FAILED_CLAIMS) { await tx.petTag.update({ where: { id: locked.id }, data: { failedClaims: fails } }); return; }
    const until = new Date(+now + claimCooldownMs(t.claimLockCount));
    await tx.petTag.update({ where: { id: locked.id }, data: { failedClaims: 0, claimLockCount: t.claimLockCount + 1, claimLockedUntil: until } });
    const recent = await tx.adminAuditLog.findFirst({ where: { action: "PET_TAG_ANOMALY", entityId: locked.id, createdAt: { gt: new Date(+now - ANOMALY_AUDIT_DEDUP_MS) } }, select: { id: true } });
    if (!recent) await tx.adminAuditLog.create({ data: { actorUserId: PET_SYSTEM_ACTOR, action: "PET_TAG_ANOMALY", entityType: "PetTag", entityId: locked.id,
      metadata: JSON.stringify({ publicCode, episode: t.claimLockCount + 1, strictUntil: until.toISOString(), failures: MAX_FAILED_CLAIMS }) } });
  });
}
// ¿La chapita está en un periodo de intentos anómalos? Lo usan las acciones para endurecer los límites por solicitante.
export async function tagAnomalyActive(publicCode: string, db: Db = prisma) {
  const t = await db.petTag.findUnique({ where: { publicCode: normalizeCode(publicCode) }, select: { status: true, claimLockedUntil: true } });
  return !!t && t.status === "UNASSIGNED" && isClaimCoolingDown(t);
}

export type ClaimInput = { publicCode: string; activationCode: string } & ({ petId: string; newPet?: never } | { newPet: PetInput; petId?: never });
// Primera activación: otorga el derecho permanente (D3). No exige PET_PROFILES previo (sin dependencia circular).
// Núcleo transaccional de la activación: bloquea la chapita (ambos códigos), crea o valida la mascota,
// invalida el código privado y otorga el derecho. Debe ejecutarse dentro de una transacción.
async function claimTagTx(tx: Tx, actor: PetActor, publicCode: string, hash: string, input: ClaimInput) {
  await assertTutor(tx, actor);
  await lockTenant(tx, actor.companyId);
  const tagId = await lockClaimableTag(tx, publicCode, hash);
  let petId: string;
  if (input.petId) {
    const pet = await ownedPet(tx, actor, input.petId);
    if (!pet) throw new PetError("Mascota no encontrada.");
    petId = pet.id;
  } else {
    await assertPetSlot(tx, actor, 1);
    petId = (await tx.pet.create({ data: { ...(cleanPet(input.newPet!, false) as Prisma.PetUncheckedCreateInput), companyId: actor.companyId, ownerUserId: actor.userId } })).id;
  }
  const now = new Date();
  await tx.petTag.update({ where: { id: tagId }, data: {
    status: "ACTIVE", companyId: actor.companyId, petId, activePetId: petId,
    activationCodeHash: null, activationCodeUsedAt: now, activatedAt: now,
  } });
  await tx.petProfileRight.create({ data: { companyId: actor.companyId, tagId, origin: "PURCHASE", grantedByUserId: actor.userId } });
  return { tagId, petId };
}

export async function claimTag(actor: PetActor, input: ClaimInput, db: Db = prisma) {
  const publicCode = normalizeCode(input.publicCode);
  const hash = hashActivationCode(input.activationCode);
  try {
    return await db.$transaction(tx => claimTagTx(tx, actor, publicCode, hash, input));
  } catch (e) {
    if (e instanceof PetError && e.message === "Código de chapita inválido.") await countFailedClaim(db, publicCode);
    if (isUnique(e)) throw new PetError("La mascota ya tiene una chapita activa; usa la reposición.");
    throw e;
  }
}

// Comprobación previa (sin activar) para el asistente de activación. Respuesta booleana genérica:
// no distingue chapita inexistente, usada, asignada o bloqueada. Los fallos cuentan para el bloqueo.
export async function checkClaimableCodes(input: { publicCode: string; activationCode: string }, db: Db = prisma) {
  const publicCode = normalizeCode(input.publicCode);
  const [row] = await db.$queryRaw<ClaimableRow[]>`
    SELECT t.id, t."claimLockedUntil", b.kind::text AS kind FROM "PetTag" t LEFT JOIN "PetTagBatch" b ON b.id = t."batchId"
    WHERE t."publicCode" = ${publicCode} AND t."activationCodeHash" = ${hashActivationCode(input.activationCode)} AND t.status = 'UNASSIGNED'
      AND NOT EXISTS (SELECT 1 FROM "ProductUnit" u JOIN "ProductCardQuarantine" q ON q."unitId" = u.id
                      WHERE u."petTagId" = t.id AND q."releasedAt" IS NULL)`;
  if (claimable(row)) return true;
  await countFailedClaim(db, publicCode);
  return false;
}

// Registro de laboratorio + activación en una sola transacción: si la chapita no puede activarse,
// la cuenta tampoco se crea. Nunca reutiliza ni modifica una cuenta existente (empresarial o personal).
export type TutorSignup = { name: string; email: string; passwordHash: string };
// Validaciones previas del registro (sin escribir): nombre y datos de la mascota.
export function validateTutorSignup(name: unknown, newPet: PetInput) {
  text(name, 60, "El nombre", true);
  cleanPet(newPet, false);
}
// Núcleo transaccional del registro: cuenta PERSONAL nueva + activación. Nunca toca cuentas existentes.
// Recibe el HMAC del código privado (la verificación de correo no conserva el código en claro).
export async function registerTutorAndClaimTx(tx: Tx, signup: TutorSignup, publicCode: string, activationHash: string, newPet: PetInput) {
  const email = String(signup.email ?? "").trim().toLowerCase();
  const name = text(signup.name, 60, "El nombre", true)!;
  const existing = await tx.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { company: { select: { accountKind: true } } } });
  if (existing) throw new PetError(existing.company.accountKind === "PERSONAL"
    ? "Ya existe una cuenta personal con este correo. Inicia sesión para activar la chapita."
    : "Este correo pertenece a una cuenta empresarial de SmartNFC. Para SmartNFC Pet usa otro correo.");
  const company = await tx.company.create({ data: { name: `Cuenta personal de ${name}`, accountKind: "PERSONAL" } });
  const user = await tx.user.create({ data: { companyId: company.id, email, name, password: signup.passwordHash, role: "COMPANY_OWNER" } });
  const actor = { userId: user.id, companyId: company.id };
  return { ...actor, ...(await claimTagTx(tx, actor, normalizeCode(publicCode), activationHash, { publicCode, activationCode: "", newPet })) };
}
export async function registerTutorAndClaim(signup: TutorSignup, codes: { publicCode: string; activationCode: string }, newPet: PetInput, db: Db = prisma) {
  const publicCode = normalizeCode(codes.publicCode);
  const hash = hashActivationCode(codes.activationCode);
  try {
    return await db.$transaction(tx => registerTutorAndClaimTx(tx, signup, publicCode, hash, newPet));
  } catch (e) {
    if (e instanceof PetError && e.message === "Código de chapita inválido.") await countFailedClaim(db, publicCode);
    if (isUnique(e)) throw new PetError("No se pudo completar el registro. Si ya tienes cuenta, inicia sesión.");
    throw e;
  }
}

// Reposición atómica: la anterior queda REPLACED apuntando a la nueva (misma mascota y tenant por FK triple).
// No otorga un derecho adicional: el cupo de mascotas no cambia.
export async function replaceTag(actor: PetActor, oldTagId: string, input: { publicCode: string; activationCode: string }, db: Db = prisma) {
  const publicCode = normalizeCode(input.publicCode);
  const hash = hashActivationCode(input.activationCode);
  try {
    return await db.$transaction(async tx => {
      await assertTutor(tx, actor);
      await lockTenant(tx, actor.companyId);
      const old = await tx.petTag.findFirst({ where: {
        id: oldTagId, companyId: actor.companyId, status: { in: ["ACTIVE", "SUSPENDED"] }, pet: { ownerUserId: actor.userId, archivedAt: null },
      } });
      if (!old?.petId) throw new PetError("Chapita no encontrada.");
      const newTagId = await lockClaimableTag(tx, publicCode, hash);
      const now = new Date();
      await tx.petTag.update({ where: { id: old.id }, data: { status: "REPLACED", activePetId: null, replacedAt: now } });
      await tx.petTag.update({ where: { id: newTagId }, data: {
        status: "ACTIVE", companyId: actor.companyId, petId: old.petId, activePetId: old.petId,
        activationCodeHash: null, activationCodeUsedAt: now, activatedAt: now,
      } });
      await tx.petTag.update({ where: { id: old.id }, data: { replacedById: newTagId } });
      return { oldTagId: old.id, newTagId, petId: old.petId };
    });
  } catch (e) {
    if (e instanceof PetError && e.message === "Código de chapita inválido.") await countFailedClaim(db, publicCode);
    throw e;
  }
}

async function setTagStatus(actor: PetActor, tagId: string, from: "ACTIVE" | "SUSPENDED", db: Db) {
  try {
    return await db.$transaction(async tx => {
      await assertTutor(tx, actor);
      await lockTenant(tx, actor.companyId);
      const tag = await tx.petTag.findFirst({ where: { id: tagId, companyId: actor.companyId, status: from, pet: { ownerUserId: actor.userId } } });
      if (!tag?.petId) throw new PetError("Chapita no encontrada.");
      await tx.petTag.update({ where: { id: tag.id }, data: from === "ACTIVE"
        ? { status: "SUSPENDED", activePetId: null, suspendedAt: new Date() }
        : { status: "ACTIVE", activePetId: tag.petId, suspendedAt: null } });
    });
  } catch (e) {
    if (isUnique(e)) throw new PetError("La mascota ya tiene otra chapita activa.");
    throw e;
  }
}
export const suspendTag = (actor: PetActor, tagId: string, db: Db = prisma) => setTagStatus(actor, tagId, "ACTIVE", db);
export const reactivateTag = (actor: PetActor, tagId: string, db: Db = prisma) => setTagStatus(actor, tagId, "SUSPENDED", db);

// ─── Superficie pública ─────────────────────────────────────────────
// Solo una chapita ACTIVE de una cuenta activa expone la ficha. Cualquier otro estado
// responde un estado neutral sin datos del tutor, aunque la mascota esté extraviada.
async function activeTag(db: Db, rawCode: string) {
  const tag = await db.petTag.findUnique({ where: { publicCode: normalizeCode(rawCode) }, select: {
    id: true, status: true, petId: true, companyId: true, company: { select: { isActive: true } }, pet: { select: { archivedAt: true } },
  } });
  return tag?.status === "ACTIVE" && tag.petId && tag.companyId && tag.company?.isActive && !tag.pet?.archivedAt ? tag as typeof tag & { petId: string; companyId: string } : null;
}

export async function getPublicProfile(rawCode: string, db: Db = prisma) {
  const tag = await activeTag(db, rawCode);
  if (!tag) return { state: "inactive" as const };
  const pet = await db.pet.findUniqueOrThrow({ where: { id_companyId: { id: tag.petId, companyId: tag.companyId } }, include: {
    contacts: { where: { consentRevokedAt: null, showPublic: true }, orderBy: { position: "asc" } },
  } });
  return { state: "active" as const, pet: {
    name: pet.name, species: pet.species, photoUrl: pet.photoUrl,
    breed: pet.showBreed ? pet.breed : null, ageLabel: pet.showAge ? pet.ageLabel : null,
    traits: pet.showTraits ? pet.traits : [], approachTips: pet.showApproach ? pet.approachTips : [],
    isLost: pet.isLost, lostSince: pet.isLost ? pet.lostSince : null, lostPlace: pet.isLost ? pet.lostPlace : null,
    contacts: pet.contacts.map(c => ({ name: c.name, relation: c.relation, whatsapp: c.allowWhatsapp, call: c.allowCall, phone: c.allowWhatsapp || c.allowCall ? c.phone : null })),
  } };
}

// Registra una lectura sin datos personales: solo chapita, mascota, tenant, origen y fecha.
export async function recordScan(rawCode: string, source: PetScanSource = "UNKNOWN", db: Db = prisma) {
  const tag = await activeTag(db, rawCode);
  if (!tag) return false;
  await db.$transaction([
    db.petScan.create({ data: { tagId: tag.id, petId: tag.petId, companyId: tag.companyId, source } }),
    db.$executeRaw`INSERT INTO "PetScanDaily" ("petId", "companyId", "day", "count") VALUES (${tag.petId}, ${tag.companyId}, CURRENT_DATE, 1)
      ON CONFLICT ("petId", "day") DO UPDATE SET "count" = "PetScanDaily"."count" + 1`,
  ]);
  return true;
}

export async function getPetStats(actor: PetActor, petId: string, db: Db = prisma) {
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    if (!(await ownedPet(tx, actor, petId))) throw new PetError("Mascota no encontrada.");
    const since = (days: number) => new Date(Date.now() - days * 86_400_000);
    const sum = async (where: Prisma.PetScanDailyWhereInput) => (await tx.petScanDaily.aggregate({ where: { petId, companyId: actor.companyId, ...where }, _sum: { count: true } }))._sum.count ?? 0;
    return { last7Days: await sum({ day: { gte: since(7) } }), last30Days: await sum({ day: { gte: since(30) } }), total: await sum({}) };
  });
}

// Datos del panel del tutor: mascotas propias con chapita vigente, contactos y lecturas agregadas.
// La serie diaria cubre los últimos 7 días terminando hoy (fecha del servidor PostgreSQL).
export async function getPanelData(actor: PetActor, db: Db = prisma) {
  return db.$transaction(async tx => {
    await assertTutor(tx, actor);
    const pets = await tx.pet.findMany({
      where: { companyId: actor.companyId, ownerUserId: actor.userId, archivedAt: null },
      include: { contacts: { orderBy: { position: "asc" } }, tags: { where: { status: { in: ["ACTIVE", "SUSPENDED"] } }, orderBy: { activatedAt: "desc" } } },
      orderBy: { createdAt: "asc" },
    });
    const ids = pets.map(p => p.id);
    const [[{ today }], daily, totals, last] = await Promise.all([
      tx.$queryRaw<{ today: Date }[]>`SELECT CURRENT_DATE AS today`,
      tx.petScanDaily.findMany({ where: { companyId: actor.companyId, petId: { in: ids }, day: { gte: new Date(Date.now() - 31 * 86_400_000) } } }),
      tx.petScanDaily.groupBy({ by: ["petId"], where: { companyId: actor.companyId, petId: { in: ids } }, _sum: { count: true } }),
      tx.petScan.groupBy({ by: ["petId"], where: { companyId: actor.companyId, petId: { in: ids } }, _max: { createdAt: true } }),
    ]);
    const dayIndex = (d: Date) => Math.round((+today - +d) / 86_400_000);
    return pets.map(p => {
      const rows = daily.filter(r => r.petId === p.id);
      const reads7d = Array.from({ length: 7 }, (_, i) => rows.find(r => dayIndex(r.day) === 6 - i)?.count ?? 0);
      return { ...p, tag: p.tags[0] ?? null, stats: {
        reads7d, last30Days: rows.filter(r => dayIndex(r.day) < 30).reduce((a, r) => a + r.count, 0),
        total: totals.find(t => t.petId === p.id)?._sum.count ?? 0, lastScanAt: last.find(l => l.petId === p.id)?._max.createdAt ?? null,
      } };
    });
  });
}

// Retención (D6): el detalle se elimina a los 90 días; los agregados diarios se conservan.
export async function purgeExpiredScans(now = new Date(), db: Db = prisma) {
  const { count } = await db.petScan.deleteMany({ where: { createdAt: { lt: new Date(+now - SCAN_RETENTION_DAYS * 86_400_000) } } });
  return count;
}

// Eliminación de cuenta (D6): borra los datos Pet del tenant y retira sus chapitas de forma terminal.
// Uso interno del flujo de eliminación de cuenta; nunca invocable con un companyId del cliente.
export async function deletePetAccountData(companyId: string, db: Db = prisma) {
  return db.$transaction(tx => deletePetAccountDataTx(tx, companyId));
}
// Núcleo transaccional (lo usa la eliminación de cuenta para hacerlo todo en una sola transacción).
// Las chapitas quedan RETIRED (estado terminal): nunca vuelven a activarse ni a reasignarse.
export async function deletePetAccountDataTx(tx: Tx, companyId: string) {
  await lockTenant(tx, companyId);
  await tx.petScan.deleteMany({ where: { companyId } });
  await tx.petScanDaily.deleteMany({ where: { companyId } });
  await tx.petContact.deleteMany({ where: { companyId } });
  await tx.petProfileRight.deleteMany({ where: { companyId } });
  await tx.petTag.updateMany({ where: { companyId }, data: {
    status: "RETIRED", petId: null, companyId: null, activePetId: null, replacedById: null, activationCodeHash: null,
  } });
  return (await tx.pet.deleteMany({ where: { companyId } })).count;
}

// Generación de lotes (uso interno/Superadmin). Devuelve los códigos privados en claro UNA sola vez para imprimirlos.
export async function createTagBatch(input: { label: string; quantity: number; createdByUserId?: string; kind?: "LAB" | "COMMERCIAL" }, db: Db = prisma) {
  return (await createTagBatchWithId(input, db)).codes;
}
// Igual que createTagBatch, devolviendo también el lote. Ante una colisión de código (P2002, improbable con
// ~131 bits) el lote completo se revierte y se regenera: nunca quedan códigos duplicados ni lotes parciales.
export async function createTagBatchWithId(input: { label: string; quantity: number; createdByUserId?: string; kind?: "LAB" | "COMMERCIAL" }, db: Db = prisma) {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 5000) throw new PetError("Cantidad de lote inválida.");
  const label = text(input.label, 80, "La identificación del lote", true)!;
  if (await findPrivateCode(db, { label })) throw new PetError(`La identificación del lote ${PRIVATE_CODE_TEXT}`);
  // Lotes comerciales solo en producción; cualquier otro entorno genera exclusivamente lotes LAB.
  const kind = input.kind ?? "LAB";
  if (kind === "COMMERCIAL" && !isProductionDeployment()) throw new PetError("Los lotes comerciales solo pueden generarse en producción.");
  for (let attempt = 1; ; attempt++) {
    try {
      const { batch, codes } = await db.$transaction(tx => insertTagBatchTx(tx, { label, kind, quantity: input.quantity, createdByUserId: input.createdByUserId }));
      return { batchId: batch.id, codes };
    } catch (e) {
      if (!isUnique(e) || attempt >= 3) throw e;
    }
  }
}

/**
 * Núcleo de la creación de un lote dentro de una transacción EXISTENTE (lo reutiliza el asistente de lotes de Core,
 * E1.2, para crear lote + registro en Core de forma atómica). Valida igual que createTagBatchWithId. Ante una colisión
 * de código lanza P2002: quien llama revierte su transacción completa y reintenta. Los códigos privados en claro solo se
 * devuelven; en la base queda únicamente su HMAC.
 */
export async function insertTagBatchTx(tx: Tx, input: { label: string; quantity: number; createdByUserId?: string; kind: "LAB" | "COMMERCIAL" }) {
  if (!Number.isSafeInteger(input.quantity) || input.quantity < 1 || input.quantity > 5000) throw new PetError("Cantidad de lote inválida.");
  const label = text(input.label, 80, "La identificación del lote", true)!;
  if (input.kind === "COMMERCIAL" && !isProductionDeployment()) throw new PetError("Los lotes comerciales solo pueden generarse en producción.");
  const codes = Array.from({ length: input.quantity }, () => ({ publicCode: randomCode(PUBLIC_CODE_LENGTH), activationCode: randomCode(ACTIVATION_CODE_LENGTH) }));
  const batch = await tx.petTagBatch.create({ data: { label, kind: input.kind, quantity: input.quantity, createdByUserId: input.createdByUserId } });
  await tx.petTag.createMany({ data: codes.map(c => ({ publicCode: c.publicCode, activationCodeHash: hashActivationCode(c.activationCode), batchId: batch.id })) });
  return { batch, codes };
}
export const isUniqueViolation = (e: unknown) => isUnique(e);
