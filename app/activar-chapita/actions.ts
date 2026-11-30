"use server";

import bcrypt from "bcryptjs";
import { headers } from "next/headers";
import { getCurrentUserContext } from "../../lib/permissions";
import { checkRateLimit } from "../../lib/rateLimit";
import * as repo from "../../lib/pet/repo";
import { ACTIVATION_CODE_LENGTH, isPublicCodeShape, normalizeCode } from "../../lib/pet/codes";
import { clientIp } from "../../lib/pet/public";
import { petSignupEnabled } from "../../lib/pet/activation";
import { PET_UNAVAILABLE, petAvailable } from "../../lib/pet/flags";

// Activación autónoma de chapitas. Los códigos llegan solo en el cuerpo de la acción (nunca en la URL),
// no se registran en logs y nunca se devuelven. Los errores de código son genéricos.
export type ActivationCodes = { publicCode: string; activationCode: string };
export type NewPetInput = { name: string; species: string; breed: string; age: string };
export type ActivationResult = { ok: true; petName: string } | { ok: false; error: string };

const GENERIC = "Los códigos no son válidos o la chapita ya fue activada.";
const LIMITED = "Demasiados intentos. Espera unos minutos y vuelve a intentarlo.";

async function limited(action: "PET_ACTIVATION" | "PET_SIGNUP") {
  return !(await checkRateLimit(clientIp(await headers()), action)).allowed;
}
function cleanCodes(c: ActivationCodes) {
  const publicCode = normalizeCode(String(c?.publicCode ?? "").slice(0, 64));
  const activationCode = normalizeCode(String(c?.activationCode ?? "").slice(0, 64));
  return isPublicCodeShape(publicCode) && activationCode.length === ACTIVATION_CODE_LENGTH ? { publicCode, activationCode } : null;
}
const newPet = (p: NewPetInput): repo.PetInput => ({ name: String(p?.name ?? ""), species: String(p?.species ?? ""), breed: String(p?.breed ?? ""), ageLabel: String(p?.age ?? "") });
function fail(e: unknown): ActivationResult {
  if (e instanceof repo.PetError) return { ok: false, error: e.message === "Código de chapita inválido." ? GENERIC : e.message };
  if (e instanceof Error && e.message === "No autorizado") return { ok: false, error: "Tu sesión expiró. Vuelve a ingresar." };
  console.error("[pet-activation] error interno", e instanceof Error ? e.name : "desconocido"); // sin datos de entrada
  return { ok: false, error: "No se pudo completar la activación. Intenta nuevamente." };
}

export async function checkCodes(codes: ActivationCodes): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  if (await limited("PET_ACTIVATION")) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  try {
    return c && await repo.checkClaimableCodes(c) ? { ok: true } : { ok: false, error: GENERIC };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

// Tutor con sesión: nueva mascota o una existente sin chapita vigente (derechos ya adquiridos).
export async function activateForCurrentUser(codes: ActivationCodes, target: { petId: string } | { newPet: NewPetInput }): Promise<ActivationResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  if (await limited("PET_ACTIVATION")) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  if (!c) return { ok: false, error: GENERIC };
  try {
    const user = await getCurrentUserContext();
    const actor = { userId: user.id, companyId: user.companyId };
    const { petId } = "petId" in (target ?? {})
      ? await repo.claimTag(actor, { ...c, petId: String((target as { petId: string }).petId) })
      : await repo.claimTag(actor, { ...c, newPet: newPet((target as { newPet: NewPetInput }).newPet) });
    const pet = await repo.getPet(actor, petId);
    return { ok: true, petName: pet?.name ?? "" };
  } catch (e) { return fail(e); }
}

// Registro de laboratorio: cuenta PERSONAL nueva + activación atómica. Nunca toca cuentas existentes.
export async function signupAndActivate(codes: ActivationCodes, account: { name: string; email: string; password: string }, pet: NewPetInput): Promise<ActivationResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  if (!petSignupEnabled()) return { ok: false, error: "El registro de cuentas nuevas no está disponible." };
  if (await limited("PET_SIGNUP") || await limited("PET_ACTIVATION")) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  if (!c) return { ok: false, error: GENERIC };
  const email = String(account?.email ?? "").trim().toLowerCase();
  const password = String(account?.password ?? "");
  if (!/^[^\s@]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/.test(email) || email.length > 120)
    return { ok: false, error: "En el laboratorio solo se aceptan correos ficticios terminados en .test." };
  if (password.length < 12 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password))
    return { ok: false, error: "La contraseña debe tener entre 12 y 128 caracteres e incluir mayúscula, minúscula, número y símbolo." };
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    await repo.registerTutorAndClaim({ name: String(account?.name ?? ""), email, passwordHash }, c, newPet(pet));
    return { ok: true, petName: String(pet?.name ?? "").trim() };
  } catch (e) { return fail(e); }
}
