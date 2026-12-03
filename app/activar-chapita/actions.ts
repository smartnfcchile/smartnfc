"use server";

import bcrypt from "bcryptjs";
import { headers } from "next/headers";
import { getCurrentUserContext } from "../../lib/permissions";
import { checkRateLimit } from "../../lib/rateLimit";
import * as repo from "../../lib/pet/repo";
import { ACTIVATION_CODE_LENGTH, isPublicCodeShape, normalizeCode } from "../../lib/pet/codes";
import { clientIp } from "../../lib/pet/public";
import { activationAttemptBlocked, recordActivationFailure, type Requester } from "../../lib/pet/attempts";
import { petLabSignup, petSignupEnabled } from "../../lib/pet/activation";
import { PET_UNAVAILABLE, petAvailable } from "../../lib/pet/flags";
import { SIGNUP_NEUTRAL, confirmTutorSignup, inspectTutorSignup, rejectTutorSignup, requestTutorSignup } from "../../lib/pet/signup";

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

const WEAK_PASSWORD = "La contraseña debe tener entre 12 y 128 caracteres e incluir mayúscula, minúscula, número y símbolo.";
const strongPassword = (p: string) => p.length >= 12 && p.length <= 128 && /[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p) && /[^A-Za-z0-9]/.test(p);
const INVALID_LINK = "El enlace no es válido o ya venció. Vuelve a iniciar la activación.";
const tokenShape = (t: unknown) => /^[A-Za-z0-9_-]{43}$/.test(String(t ?? ""));
async function signupGate(): Promise<string | null> {
  if (!(await petAvailable())) return PET_UNAVAILABLE;
  if (!petSignupEnabled()) return "El registro de cuentas nuevas no está disponible.";
  return null;
}

// Registro con verificación de correo (laboratorio o registro comercial aprobado): valida y verifica los códigos con los límites por
// solicitante, guarda una solicitud sin reservar la chapita ni contraseña y envía el enlace.
// La contraseña la define solo el destinatario del correo al confirmar. La respuesta exitosa es neutral.
export type SignupRequestResult = { ok: true; message: string } | { ok: false; error: string };
export async function requestSignup(codes: ActivationCodes, account: { name: string; email: string }, pet: NewPetInput, acceptedTerms: boolean): Promise<SignupRequestResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  if (!petSignupEnabled()) return { ok: false, error: "El registro de cuentas nuevas no está disponible." };
  if (await limited("PET_SIGNUP")) return { ok: false, error: LIMITED };
  const email = String(account?.email ?? "").trim().toLowerCase();
  // Laboratorio: solo correos ficticios .test. Registro comercial: correo con formato válido (se verifica con el enlace).
  if (petLabSignup()) {
    if (!/^[^\s@]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/.test(email) || email.length > 120)
      return { ok: false, error: "En el laboratorio solo se aceptan correos ficticios terminados en .test." };
  } else if (!/^[^\s@]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(email) || email.length > 120)
    return { ok: false, error: "Ingresa un correo válido." };
  if (acceptedTerms !== true) return { ok: false, error: "Debes aceptar las condiciones y la política de privacidad." };
  const req = await requester();
  if (await activationAttemptBlocked(req, String(codes?.publicCode ?? ""))) return { ok: false, error: LIMITED };
  const c = cleanCodes(codes);
  if (!c) return { ok: false, error: GENERIC };
  try {
    if (!(await repo.checkClaimableCodes(c))) { await recordActivationFailure(req, c.publicCode); return { ok: false, error: GENERIC }; }
    // Límite por buzón (sin revelarlo: se responde igual que un envío correcto).
    if (!(await checkRateLimit(email, "PET_SIGNUP_EMAIL")).allowed) return { ok: true, message: SIGNUP_NEUTRAL };
    return { ok: true, ...(await requestTutorSignup({ name: String(account?.name ?? ""), email, codes: c, pet: newPet(pet), acceptedTerms })) };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

// Vista previa del enlace (sin consumirlo): qué chapita y mascota se registran y con qué correo.
export type SignupPreview = { email: string; tutorName: string; publicCode: string; petName: string; species: string; breed: string };
export async function inspectSignup(token: string): Promise<{ ok: true; preview: SignupPreview } | { ok: false; error: string }> {
  const gate = await signupGate(); if (gate) return { ok: false, error: gate };
  if (!(await checkRateLimit(clientIp(await headers()), "PET_SIGNUP_VERIFY")).allowed) return { ok: false, error: LIMITED };
  if (!tokenShape(token)) return { ok: false, error: INVALID_LINK };
  try {
    const p = await inspectTutorSignup(String(token));
    return { ok: true, preview: { email: p.email, tutorName: p.tutorName, publicCode: p.publicCode, petName: p.petName, species: p.species, breed: p.breed } };
  } catch (e) { return fail(e) as { ok: false; error: string }; }
}

// Confirmación del correo: el destinatario define su contraseña y acepta las condiciones; se consume el token y se
// completa cuenta + activación de forma atómica. La contraseña no se registra ni se devuelve.
export async function confirmSignup(token: string, password: string, acceptedTerms: boolean): Promise<ActivationResult> {
  const gate = await signupGate(); if (gate) return { ok: false, error: gate };
  if (!(await checkRateLimit(clientIp(await headers()), "PET_SIGNUP_VERIFY")).allowed) return { ok: false, error: LIMITED };
  if (!tokenShape(token)) return { ok: false, error: INVALID_LINK };
  const pw = String(password ?? "");
  if (!strongPassword(pw)) return { ok: false, error: WEAK_PASSWORD };
  if (acceptedTerms !== true) return { ok: false, error: "Debes aceptar las condiciones y la política de privacidad." };
  try {
    const r = await confirmTutorSignup(String(token), { passwordHash: await bcrypt.hash(pw, 12), acceptedTerms: true });
    return { ok: true, petName: r.petName };
  } catch (e) { return fail(e); }
}

// «No fui yo»: anula la solicitud (y las demás pendientes del mismo correo) sin crear cuenta ni activar la chapita.
export async function rejectSignup(token: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const gate = await signupGate(); if (gate) return { ok: false, error: gate };
  if (!(await checkRateLimit(clientIp(await headers()), "PET_SIGNUP_VERIFY")).allowed) return { ok: false, error: LIMITED };
  if (!tokenShape(token)) return { ok: false, error: INVALID_LINK };
  try { await rejectTutorSignup(String(token)); return { ok: true }; } catch (e) { return fail(e) as { ok: false; error: string }; }
}
