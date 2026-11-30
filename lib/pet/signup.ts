import { createHash, randomBytes } from "node:crypto";
import React from "react";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { sendEmail } from "../email/send-email";
import PetSignupEmail from "../../emails/PetSignupEmail";
import { hashActivationCode, normalizeCode } from "./codes";
import { PET_PRIVACY_VERSION, PET_TERMS_VERSION } from "./legal-versions";
import { PET_SYSTEM_ACTOR, PetError, registerTutorAndClaimTx, validateTutorSignup, type PetInput } from "./repo";

// Registro de tutores con verificación de correo (etapas 8.4 y 8.6). Habilitado solo donde petSignupEnabled() (activation.ts).
// 1) requestTutorSignup: con códigos ya verificados, guarda una solicitud SIN contraseña (sin reservar la chapita) y
//    envía el enlace. La respuesta es siempre la misma, exista o no una cuenta con ese correo (sin enumeración).
// 2) inspectTutorSignup: sin consumir el token, muestra al destinatario qué chapita y mascota se registran.
// 3) confirmTutorSignup: el destinatario define su contraseña y acepta las condiciones; el token se consume (un solo
//    uso, 30 min) en la misma transacción que crea la cuenta y activa la chapita. Así quien inició la solicitud nunca
//    conoce la contraseña de la cuenta creada con un correo ajeno.
// 4) rejectTutorSignup («No fui yo»): anula la solicitud y las demás pendientes de ese correo, sin crear nada.
export { PET_PRIVACY_VERSION, PET_TERMS_VERSION } from "./legal-versions";
export const SIGNUP_TOKEN_TTL_MIN = 30;
export const SIGNUP_NEUTRAL = "Si los datos son correctos, te enviamos un correo para confirmar tu cuenta. Revisa tu bandeja de entrada.";
const INVALID_LINK = "El enlace no es válido o ya venció. Vuelve a iniciar la activación.";

type Db = PrismaClient;
export const hashSignupToken = (token: string) => createHash("sha256").update(token).digest("hex");
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3100";

export type SignupRequestInput = {
  name: string; email: string;
  codes: { publicCode: string; activationCode: string };
  pet: PetInput; acceptedTerms: boolean;
};

export async function requestTutorSignup(input: SignupRequestInput, db: Db = prisma) {
  if (input.acceptedTerms !== true) throw new PetError("Debes aceptar las condiciones y la política de privacidad.");
  validateTutorSignup(input.name, input.pet);
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  const existing = await db.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } }, select: { id: true } });
  if (existing) {
    await sendEmail({ to: email, subject: "Tu cuenta SmartNFC Pet", react: React.createElement(PetSignupEmail, { name, existingAccount: true }) });
    return { message: SIGNUP_NEUTRAL };
  }
  const token = randomBytes(32).toString("base64url");
  const now = new Date();
  await db.$transaction(async tx => {
    // Una sola solicitud vigente por correo: la anterior queda invalidada.
    await tx.petSignupRequest.updateMany({ where: { email, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    await tx.petSignupRequest.create({ data: {
      email, name,
      publicCode: normalizeCode(input.codes.publicCode), activationCodeHash: hashActivationCode(input.codes.activationCode),
      petDraft: input.pet as unknown as Prisma.InputJsonValue,
      termsVersion: PET_TERMS_VERSION, privacyVersion: PET_PRIVACY_VERSION, acceptedAt: now,
      tokenHash: hashSignupToken(token), expiresAt: new Date(+now + SIGNUP_TOKEN_TTL_MIN * 60_000),
    } });
  });
  const confirmUrl = `${appUrl()}/activar-chapita/confirmar#t=${token}`;
  const sent = await sendEmail({ to: email, subject: "Confirma tu correo · SmartNFC Pet", react: React.createElement(PetSignupEmail, { name, confirmUrl, expiresInMinutes: SIGNUP_TOKEN_TTL_MIN }) });
  if (!sent.success) console.error("[pet-signup] no se pudo entregar el correo de verificación"); // sin datos personales
  return { message: SIGNUP_NEUTRAL };
}

type PendingRequest = Awaited<ReturnType<Db["petSignupRequest"]["findUniqueOrThrow"]>>;
async function pending(token: string, db: Db | Prisma.TransactionClient): Promise<PendingRequest | null> {
  const req = await db.petSignupRequest.findUnique({ where: { tokenHash: hashSignupToken(String(token ?? "")) } });
  return req && !req.usedAt && !req.rejectedAt && req.expiresAt > new Date() ? req : null;
}

// Vista previa para el destinatario: no consume el token ni revela los códigos privados.
export async function inspectTutorSignup(token: string, db: Db = prisma) {
  const req = await pending(token, db);
  if (!req) throw new PetError(INVALID_LINK);
  const pet = req.petDraft as { name?: string; species?: string; breed?: string };
  return { email: req.email, tutorName: req.name, publicCode: req.publicCode, petName: String(pet?.name ?? ""), species: String(pet?.species ?? ""), breed: String(pet?.breed ?? ""),
    termsVersion: PET_TERMS_VERSION, privacyVersion: PET_PRIVACY_VERSION, expiresAt: req.expiresAt };
}

export type SignupConfirmation = { passwordHash: string; acceptedTerms: boolean };
export async function confirmTutorSignup(token: string, confirmation: SignupConfirmation, db: Db = prisma) {
  if (confirmation?.acceptedTerms !== true) throw new PetError("Debes aceptar las condiciones y la política de privacidad.");
  if (!confirmation.passwordHash) throw new PetError("Define una contraseña para tu cuenta.");
  const tokenHash = hashSignupToken(String(token ?? ""));
  let req: PendingRequest | null = null;
  try {
    return await db.$transaction(async tx => {
      // Consumo atómico del token dentro de la misma transacción: solo una confirmación concurrente lo obtiene.
      const now = new Date();
      const claimed = await tx.petSignupRequest.updateMany({ where: { tokenHash, usedAt: null, rejectedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
      if (claimed.count !== 1) throw new PetError(INVALID_LINK);
      req = await tx.petSignupRequest.findUniqueOrThrow({ where: { tokenHash } });
      const done = await registerTutorAndClaimTx(tx, { name: req.name, email: req.email, passwordHash: confirmation.passwordHash }, req.publicCode, req.activationCodeHash, req.petDraft as unknown as PetInput);
      await tx.petSignupRequest.update({ where: { id: req.id }, data: { userId: done.userId, passwordHash: null } }); // descarta cualquier hash heredado
      // La aceptación legal vale la del destinatario (versiones vigentes al confirmar) y se guarda de forma duradera.
      await tx.petLegalAcceptance.create({ data: { userId: done.userId, companyId: done.companyId, termsVersion: PET_TERMS_VERSION, privacyVersion: PET_PRIVACY_VERSION, acceptedAt: now, source: "PET_SIGNUP_CONFIRM" } });
      await tx.adminAuditLog.create({ data: { actorUserId: done.userId, action: "PET_SIGNUP_COMPLETED", entityType: "User", entityId: done.userId, companyId: done.companyId,
        metadata: JSON.stringify({ termsVersion: PET_TERMS_VERSION, privacyVersion: PET_PRIVACY_VERSION, acceptedAt: now.toISOString(), tagId: done.tagId }) } });
      return { email: req.email, petName: String((req.petDraft as { name?: string })?.name ?? ""), ...done };
    });
  } catch (e) {
    if (e instanceof PetError && e.message === INVALID_LINK) throw e;
    // Falló el registro (chapita ya usada, correo con cuenta): la solicitud queda anulada, sin reintentos.
    await db.petSignupRequest.updateMany({ where: { tokenHash, usedAt: null }, data: { usedAt: new Date() } }).catch(() => undefined);
    await db.petSignupRequest.updateMany({ where: { tokenHash }, data: { passwordHash: null } }).catch(() => undefined);
    if (e instanceof PetError && e.message === "Código de chapita inválido.")
      throw new PetError("La chapita ya fue activada o sus códigos cambiaron. Vuelve a iniciar la activación.");
    if (e instanceof PetError) throw e.message.startsWith("Ya existe") || e.message.startsWith("Este correo") ? new PetError("No se pudo completar el registro. Si ya tienes cuenta, inicia sesión.") : e;
    if (e && typeof e === "object" && (e as { code?: string }).code === "P2002") throw new PetError("No se pudo completar el registro. Si ya tienes cuenta, inicia sesión.");
    throw e;
  }
}

// «No fui yo»: anula esta solicitud y cualquier otra pendiente para el mismo correo. No crea cuenta ni toca la chapita.
export async function rejectTutorSignup(token: string, db: Db = prisma) {
  return db.$transaction(async tx => {
    const now = new Date();
    const tokenHash = hashSignupToken(String(token ?? ""));
    const r = await tx.petSignupRequest.updateMany({ where: { tokenHash, usedAt: null, rejectedAt: null, expiresAt: { gt: now } }, data: { usedAt: now, rejectedAt: now, passwordHash: null } });
    if (r.count !== 1) throw new PetError(INVALID_LINK);
    const { email } = await tx.petSignupRequest.findUniqueOrThrow({ where: { tokenHash }, select: { email: true } });
    const others = await tx.petSignupRequest.updateMany({ where: { email, usedAt: null, rejectedAt: null }, data: { usedAt: now, rejectedAt: now, passwordHash: null } });
    await tx.adminAuditLog.create({ data: { actorUserId: PET_SYSTEM_ACTOR, action: "PET_SIGNUP_REJECTED", entityType: "PetSignupRequest", entityId: tokenHash.slice(0, 16), metadata: JSON.stringify({ alsoCancelled: others.count }) } }); // sin correo
    return { cancelled: 1 + others.count };
  });
}
