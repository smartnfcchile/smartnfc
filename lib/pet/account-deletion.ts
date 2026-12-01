import bcrypt from "bcryptjs";
import { prisma } from "../prisma";
import { keyFromPhotoUrl, petPhotoStore } from "./photo-store";
import { PetError, deletePetAccountDataTx, type PetActor } from "./repo";

// Eliminación de una cuenta personal SmartNFC Pet (etapa 8.5). Exige reautenticación (contraseña actual) y la
// confirmación escrita ELIMINAR. En una sola transacción:
// - datos Pet: mascotas, contactos, lecturas, agregados y derechos se borran; las chapitas quedan RETIRED
//   (estado terminal, sin código privado): nunca se reasignan ni se reactivan, la ficha pública queda inactiva;
// - solicitudes de registro, tokens de recuperación y de activación del usuario se borran;
// - usuario y cuenta se anonimizan y desactivan (sin nombre, correo real ni contraseña). getCurrentUserContext
//   rechaza en cada solicitud a usuarios inactivos, por lo que las sesiones abiertas dejan de servir de inmediato.
// Después se borran los archivos de fotos. Solo cuentas PERSONAL sin otros productos: nunca toca empresas.
export const DELETE_CONFIRMATION = "ELIMINAR";
const DELETED_DOMAIN = "eliminado.invalid";
type Db = typeof prisma;

export async function deletePetAccount(actor: PetActor, input: { password: string; confirmation: string }, db: Db = prisma, store = petPhotoStore()) {
  if (String(input?.confirmation ?? "").trim() !== DELETE_CONFIRMATION) throw new PetError(`Escribe ${DELETE_CONFIRMATION} para confirmar.`);
  const user = await db.user.findFirst({ where: { id: actor.userId, companyId: actor.companyId, isActive: true, status: "ACTIVE" },
    select: { email: true, password: true, company: { select: { accountKind: true, isActive: true } } } });
  if (!user || !user.company.isActive) throw new PetError("No autorizado.");
  if (user.company.accountKind !== "PERSONAL") throw new PetError("Solo las cuentas personales SmartNFC Pet pueden eliminarse desde aquí.");
  if (!user.password || !(await bcrypt.compare(String(input?.password ?? ""), user.password))) throw new PetError("La contraseña no es correcta.");
  const [others, cards, licenses] = await Promise.all([
    db.user.count({ where: { companyId: actor.companyId, id: { not: actor.userId } } }),
    db.card.count({ where: { companyId: actor.companyId } }),
    db.companyProductLicense.count({ where: { companyId: actor.companyId } }),
  ]);
  if (others || cards || licenses) throw new PetError("Esta cuenta tiene otros productos o usuarios SmartNFC. Contacta a soporte para eliminarla.");

  const photos = (await db.pet.findMany({ where: { companyId: actor.companyId }, select: { photoUrl: true } })).map(p => keyFromPhotoUrl(p.photoUrl)).filter((k): k is string => !!k);
  const summary = await db.$transaction(async tx => {
    const tagsRetired = await tx.petTag.count({ where: { companyId: actor.companyId } });
    const pets = await deletePetAccountDataTx(tx, actor.companyId);
    await tx.petSignupRequest.deleteMany({ where: { OR: [{ email: user.email.toLowerCase() }, { userId: actor.userId }] } });
    await tx.passwordResetToken.deleteMany({ where: { userId: actor.userId } });
    await tx.userActivationToken.deleteMany({ where: { userId: actor.userId } });
    await tx.user.update({ where: { id: actor.userId }, data: { name: null, email: `cuenta-${actor.userId}@${DELETED_DOMAIN}`, password: null, isActive: false, status: "DELETED" } });
    await tx.company.update({ where: { id: actor.companyId }, data: { name: "Cuenta personal eliminada", slug: null, isActive: false, internalNotes: null } });
    await tx.adminAuditLog.create({ data: { actorUserId: actor.userId, action: "PET_ACCOUNT_DELETED", entityType: "Company", entityId: actor.companyId, companyId: actor.companyId,
      metadata: JSON.stringify({ pets, tagsRetired, photos: photos.length }) } }); // sin datos personales
    return { pets, tagsRetired, photos: photos.length };
  });
  for (const key of photos) await store?.delete(key).catch(() => console.error("[pet-delete] archivo de foto pendiente; lo retirará el mantenimiento"));
  return summary;
}

// Verificación de la eliminación: todo debe ser 0/false. Idempotente y sin efectos; la usan las pruebas y soporte.
export async function verifyPetAccountDeletion(companyId: string, userId: string, db: Db = prisma, store = petPhotoStore()) {
  const [user, company] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { name: true, email: true, password: true, isActive: true } }),
    db.company.findUnique({ where: { id: companyId }, select: { isActive: true, name: true } }),
  ]);
  const files = store ? await store.list() : [];
  const remaining = {
    pets: await db.pet.count({ where: { companyId } }),
    contacts: await db.petContact.count({ where: { companyId } }),
    scans: await db.petScan.count({ where: { companyId } }),
    daily: await db.petScanDaily.count({ where: { companyId } }),
    rights: await db.petProfileRight.count({ where: { companyId } }),
    tagsLinked: await db.petTag.count({ where: { companyId } }),
    signupRequests: await db.petSignupRequest.count({ where: { userId } }),
    resetTokens: await db.passwordResetToken.count({ where: { userId } }),
    userPersonalData: !!(user && (user.name || user.password || !user.email.endsWith(`@${DELETED_DOMAIN}`) || user.isActive)),
    companyActive: !!company?.isActive,
  };
  return { complete: Object.values(remaining).every(v => v === 0 || v === false), remaining, photoFilesInStore: files.length };
}
