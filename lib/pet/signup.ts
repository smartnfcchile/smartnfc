import { createHash, randomBytes } from "node:crypto";
import React from "react";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "../prisma";
import { sendEmail } from "../email/send-email";
import PetSignupEmail from "../../emails/PetSignupEmail";
import { hashActivationCode, normalizeCode } from "./codes";
import { PetError, registerTutorAndClaimTx, validateTutorSignup, type PetInput } from "./repo";

// Registro de tutores con verificación de correo (etapa 8.4). Habilitado solo donde petSignupEnabled() (laboratorio).
// 1) requestTutorSignup: con códigos ya verificados, guarda una solicitud (sin reservar la chapita) y envía el enlace.
//    La respuesta es siempre la misma, exista o no una cuenta con ese correo (sin enumeración).
// 2) confirmTutorSignup: consume el token (un solo uso, 30 min) y crea cuenta + activación en una sola transacción.
export const PET_TERMS_VERSION = "lab-2026-11-30-provisional";
export const PET_PRIVACY_VERSION = "lab-2026-11-30-provisional";
export const SIGNUP_TOKEN_TTL_MIN = 30;
export const SIGNUP_NEUTRAL = "Si los datos son correctos, te enviamos un correo para confirmar tu cuenta. Revisa tu bandeja de entrada.";
const INVALID_LINK = "El enlace no es válido o ya venció. Vuelve a iniciar la activación.";

type Db = PrismaClient;
export const hashSignupToken = (token: string) => createHash("sha256").update(token).digest("hex");
const appUrl = () => process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3100";

export type SignupRequestInput = {
  name: string; email: string; passwordHash: string;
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
      email, name, passwordHash: input.passwordHash,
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

export async function confirmTutorSignup(token: string, db: Db = prisma) {
  const tokenHash = hashSignupToken(String(token ?? ""));
  const now = new Date();
  // Consumo atómico del token: solo una confirmación concurrente puede marcarlo como usado.
  const claimed = await db.petSignupRequest.updateMany({ where: { tokenHash, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
  if (claimed.count !== 1) throw new PetError(INVALID_LINK);
  const req = await db.petSignupRequest.findUniqueOrThrow({ where: { tokenHash } });
  try {
    const r = await db.$transaction(async tx => {
      const done = await registerTutorAndClaimTx(tx, { name: req.name, email: req.email, passwordHash: req.passwordHash }, req.publicCode, req.activationCodeHash, req.petDraft as unknown as PetInput);
      await tx.petSignupRequest.update({ where: { id: req.id }, data: { userId: done.userId, passwordHash: "" } });
      await tx.adminAuditLog.create({ data: { actorUserId: done.userId, action: "PET_SIGNUP_COMPLETED", entityType: "User", entityId: done.userId, companyId: done.companyId,
        metadata: JSON.stringify({ termsVersion: req.termsVersion, privacyVersion: req.privacyVersion, acceptedAt: req.acceptedAt.toISOString(), tagId: done.tagId }) } });
      return done;
    });
    return { email: req.email, petName: String((req.petDraft as { name?: string })?.name ?? "") , ...r };
  } catch (e) {
    // El token ya se consumió: no se reintenta. Se borra la contraseña de la solicitud fallida.
    await db.petSignupRequest.update({ where: { id: req.id }, data: { passwordHash: "" } }).catch(() => undefined);
    if (e instanceof PetError && e.message === "Código de chapita inválido.")
      throw new PetError("La chapita ya fue activada o sus códigos cambiaron. Vuelve a iniciar la activación.");
    if (e instanceof PetError) throw e.message.startsWith("Ya existe") || e.message.startsWith("Este correo") ? new PetError("No se pudo completar el registro. Si ya tienes cuenta, inicia sesión.") : e;
    if (e && typeof e === "object" && (e as { code?: string }).code === "P2002") throw new PetError("No se pudo completar el registro. Si ya tienes cuenta, inicia sesión.");
    throw e;
  }
}
