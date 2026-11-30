"use server";

import bcrypt from "bcryptjs";
import { headers } from "next/headers";
import { getCurrentUserContext } from "../../lib/permissions";
import { checkRateLimit } from "../../lib/rateLimit";
import * as repo from "../../lib/pet/repo";
import { ACTIVATION_CODE_LENGTH, isPublicCodeShape, normalizeCode } from "../../lib/pet/codes";
import { clientIp } from "../../lib/pet/public";
import { activationAttemptBlocked, recordActivationFailure, type Requester } from "../../lib/pet/attempts";
import { petSignupEnabled } from "../../lib/pet/activation";
import { PET_UNAVAILABLE, petAvailable } from "../../lib/pet/flags";
import { SIGNUP_NEUTRAL, confirmTutorSignup, requestTutorSignup } from "../../lib/pet/signup";

// Activación autónoma de chapitas. Los códigos llegan solo en el cuerpo de la acción (nunca en la URL),
// no se registran en logs y nunca se devuelven. Los errores de código son genéricos.
export type ActivationCodes = { publicCode: string; activationCode: string };
export type NewPetInput = { name: string; species: string; breed: string; age: string };
export type ActivationResult = { ok: true; petName: string } | { ok: false; error: string };

const GENERIC = "Los códigos no son válidos o la chapita ya fue activada.";
const LIMITED = "Demasiados intentos. Espera unos minutos y vuelve a intentarlo.";

async function limited(action: "PET_SIGNUP") {
  return !(await checkRateLimit(clientIp(await headers()), action)).allowed;
}
async function requester(userId?: string): Promise<Requester> { return { ip: clientIp(await headers()), userId }; }
// Un fallo de código cuenta para el solicitante (IP+chapita), nunca bloquea a otros.
async function failed(req: Requester, publicCode: string, r: ActivationResult) {
  if (!r.ok && r.error === GENERIC) await recordActivationFailure(req, publicCode);
  return r;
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
  const req = await requester();
  if (await activationAttemptBlocked(req, String(codes?.publicCode ?? ""))) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  if (!c) return { ok: false, error: GENERIC };
  try {
    if (await repo.checkClaimableCodes(c)) return { ok: true };
    await recordActivationFailure(req, c.publicCode);
    return { ok: false, error: GENERIC };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

// Tutor con sesión: nueva mascota o una existente sin chapita vigente (derechos ya adquiridos).
export async function activateForCurrentUser(codes: ActivationCodes, target: { petId: string } | { newPet: NewPetInput }): Promise<ActivationResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  let user: Awaited<ReturnType<typeof getCurrentUserContext>>;
  try { user = await getCurrentUserContext(); } catch (e) { return fail(e); }
  const req = await requester(user.id);
  if (await activationAttemptBlocked(req, String(codes?.publicCode ?? ""))) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  if (!c) return { ok: false, error: GENERIC };
  try {
    const actor = { userId: user.id, companyId: user.companyId };
    const { petId } = "petId" in (target ?? {})
      ? await repo.claimTag(actor, { ...c, petId: String((target as { petId: string }).petId) })
      : await repo.claimTag(actor, { ...c, newPet: newPet((target as { newPet: NewPetInput }).newPet) });
    const pet = await repo.getPet(actor, petId);
    return { ok: true, petName: pet?.name ?? "" };
  } catch (e) { return failed(req, c.publicCode, fail(e)); }
}

// Registro con verificación de correo (solo laboratorio): valida y verifica los códigos con los límites por
// solicitante, guarda una solicitud sin reservar la chapita y envía el enlace (buzón simulado, sin correos reales).
// La respuesta exitosa es neutral: no revela si el correo ya tiene cuenta.
export type SignupRequestResult = { ok: true; message: string } | { ok: false; error: string };
export async function requestSignup(codes: ActivationCodes, account: { name: string; email: string; password: string }, pet: NewPetInput, acceptedTerms: boolean): Promise<SignupRequestResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  if (!petSignupEnabled()) return { ok: false, error: "El registro de cuentas nuevas no está disponible." };
  if (await limited("PET_SIGNUP")) return { ok: false, error: LIMITED };
  const email = String(account?.email ?? "").trim().toLowerCase();
  const password = String(account?.password ?? "");
  if (!/^[^\s@]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/.test(email) || email.length > 120)
    return { ok: false, error: "En el laboratorio solo se aceptan correos ficticios terminados en .test." };
  if (password.length < 12 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password))
    return { ok: false, error: "La contraseña debe tener entre 12 y 128 caracteres e incluir mayúscula, minúscula, número y símbolo." };
  if (acceptedTerms !== true) return { ok: false, error: "Debes aceptar las condiciones y la política de privacidad." };
  const req = await requester();
  if (await activationAttemptBlocked(req, String(codes?.publicCode ?? ""))) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  if (!c) return { ok: false, error: GENERIC };
  try {
    if (!(await repo.checkClaimableCodes(c))) { await recordActivationFailure(req, c.publicCode); return { ok: false, error: GENERIC }; }
    // Límite por buzón (sin revelarlo: se responde igual que un envío correcto).
    const passwordHash = await bcrypt.hash(password, 12);
    if (!(await checkRateLimit(email, "PET_SIGNUP_EMAIL")).allowed) return { ok: true, message: SIGNUP_NEUTRAL };
    return { ok: true, ...(await requestTutorSignup({ name: String(account?.name ?? ""), email, passwordHash, codes: c, pet: newPet(pet), acceptedTerms })) };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

// Confirmación del correo: consume el token y completa cuenta + activación de forma atómica.
export async function confirmSignup(token: string): Promise<ActivationResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  if (!petSignupEnabled()) return { ok: false, error: "El registro de cuentas nuevas no está disponible." };
  if (!(await checkRateLimit(clientIp(await headers()), "PET_SIGNUP_VERIFY")).allowed) return { ok: false, error: LIMITED };
  const t = String(token ?? "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(t)) return { ok: false, error: "El enlace no es válido o ya venció. Vuelve a iniciar la activación." };
  try {
    const r = await confirmTutorSignup(t);
    return { ok: true, petName: r.petName };
  } catch (e) { return fail(e); }
}
