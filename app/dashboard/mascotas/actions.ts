"use server";

import { headers } from "next/headers";
import { getCurrentUserContext } from "../../../lib/permissions";
import { activationAttemptBlocked, recordActivationFailure } from "../../../lib/pet/attempts";
import { clientIp } from "../../../lib/pet/public";
import * as repo from "../../../lib/pet/repo";
import { removePetPhoto, setLabPetPhoto } from "../../../lib/pet/photos";
import { deletePetAccount } from "../../../lib/pet/account-deletion";
import { checkRateLimit } from "../../../lib/rateLimit";
import { loadPanel } from "../../../lib/pet/panel-view";
import type { PanelResult, PetDraft, TagCodes } from "../../demo/pet/panel/PetPanel";
import type { Visibility } from "../../../lib/pet/panel-types";
import { PET_UNAVAILABLE, isProductionDeployment, petAvailable } from "../../../lib/pet/flags";

// El actor sale siempre de la sesión revalidada contra la base; los IDs del cliente solo
// seleccionan recursos y el repositorio comprueba tenant y propietario en cada operación.
async function actor(): Promise<repo.PetActor> {
  const user = await getCurrentUserContext();
  return { userId: user.id, companyId: user.companyId };
}

async function run(op: (a: repo.PetActor) => Promise<unknown>): Promise<PanelResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  try {
    const a = await actor();
    await op(a);
    return { ok: true, pets: await loadPanel(a) };
  } catch (e) {
    if (e instanceof repo.PetError) return { ok: false, error: e.message };
    if (e instanceof Error && e.message === "No autorizado") return { ok: false, error: "Tu sesión expiró. Vuelve a ingresar." };
    console.error("[pet-panel]", e);
    return { ok: false, error: "No se pudo guardar. Intenta nuevamente." };
  }
}

// Operaciones que verifican códigos de activación: límites por solicitante antes y registro del fallo después.
async function runWithCodes(publicCode: string, op: (a: repo.PetActor) => Promise<unknown>): Promise<PanelResult> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  let req: { ip: string; userId: string };
  try { req = { ip: clientIp(await headers()), userId: (await actor()).userId }; }
  catch { return { ok: false, error: "Tu sesión expiró. Vuelve a ingresar." }; }
  if (await activationAttemptBlocked(req, publicCode)) return { ok: false, error: "Demasiados intentos. Espera unos minutos y vuelve a intentarlo." };
  const r = await run(op);
  if (!r.ok && r.error === "Código de chapita inválido.") await recordActivationFailure(req, publicCode);
  return r;
}

const id = (v: unknown) => {
  if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new repo.PetError("Solicitud inválida.");
  return v;
};
const bool = (v: unknown) => v === true;
const codes = (c: TagCodes) => ({ publicCode: String(c?.publicCode ?? ""), activationCode: String(c?.activationCode ?? "") });
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : undefined);
const draft = (d: PetDraft) => ({
  name: String(d?.name ?? ""), species: d?.species === undefined ? undefined : String(d.species),
  breed: String(d?.breed ?? ""), ageLabel: String(d?.age ?? ""), traits: strings(d?.traits), approachTips: strings(d?.approach),
});
const newPet = (d: PetDraft & { species: string }) => ({ ...draft(d), species: String(d?.species ?? "") });

export async function savePet(petId: string, data: PetDraft) {
  return run(a => repo.updatePet(a, id(petId), draft(data)));
}
// Fotos de prueba fijas del laboratorio: nunca en producción (allí solo se usan fotos subidas por el tutor).
export async function setPhoto(petId: string, photo: string) {
  if (isProductionDeployment()) return { ok: false, error: "Foto no permitida." } as PanelResult;
  return run(a => setLabPetPhoto(a, id(petId), String(photo)));
}
export async function removePhoto(petId: string) {
  return run(a => removePetPhoto(a, id(petId)));
}
export async function setVisibility(petId: string, v: Visibility) {
  return run(a => repo.updatePet(a, id(petId), { showBreed: bool(v?.breed), showAge: bool(v?.age), showTraits: bool(v?.traits), showApproach: bool(v?.approach) }));
}
export async function setLost(petId: string, lost: boolean, place?: string) {
  return run(a => repo.setLostMode(a, id(petId), bool(lost), typeof place === "string" ? place : undefined));
}
export async function addContact(petId: string, input: { name: string; relation: string; phone: string; consent: boolean }) {
  return run(a => repo.addContact(a, id(petId), { name: String(input?.name ?? ""), relation: String(input?.relation ?? ""), phone: String(input?.phone ?? ""), consentDeclared: bool(input?.consent) }));
}
export async function setContact(contactId: string, flags: { visible: boolean; whatsapp: boolean; call: boolean }) {
  return run(a => repo.setContactVisibility(a, id(contactId), { showPublic: bool(flags?.visible), allowWhatsapp: bool(flags?.whatsapp), allowCall: bool(flags?.call) }));
}
export async function revokeContact(contactId: string) {
  return run(a => repo.revokeContactConsent(a, id(contactId)));
}
export async function createPet(input: PetDraft & { species: string }) {
  return run(a => repo.createPet(a, newPet(input)));
}
export async function claimTag(c: TagCodes, target: { petId: string } | { newPet: PetDraft & { species: string } }) {
  return runWithCodes(codes(c).publicCode, a => repo.claimTag(a, "petId" in (target ?? {})
    ? { ...codes(c), petId: id((target as { petId: string }).petId) }
    : { ...codes(c), newPet: newPet((target as { newPet: PetDraft & { species: string } }).newPet) }));
}
export async function setTagStatus(tagId: string, action: "suspend" | "reactivate") {
  return run(a => action === "suspend" ? repo.suspendTag(a, id(tagId)) : action === "reactivate" ? repo.reactivateTag(a, id(tagId)) : Promise.reject(new repo.PetError("Solicitud inválida.")));
}
export async function replaceTag(tagId: string, c: TagCodes) {
  return runWithCodes(codes(c).publicCode, a => repo.replaceTag(a, id(tagId), codes(c)));
}

// Eliminación de la cuenta Pet: reautenticación con la contraseña actual, confirmación escrita y límite por cuenta.
export async function deleteMyPetAccount(password: string, confirmation: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  try {
    const a = await actor();
    if (!(await checkRateLimit(`user:${a.userId}`, "PET_ACCOUNT_DELETE")).allowed) return { ok: false, error: "Demasiados intentos. Espera unos minutos." };
    await deletePetAccount(a, { password: String(password ?? "").slice(0, 200), confirmation: String(confirmation ?? "").slice(0, 20) });
    return { ok: true };
  } catch (e) {
    if (e instanceof repo.PetError) return { ok: false, error: e.message };
    if (e instanceof Error && e.message === "No autorizado") return { ok: false, error: "Tu sesión expiró. Vuelve a ingresar." };
    console.error("[pet-delete] error interno", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: "No se pudo eliminar la cuenta. Intenta nuevamente." };
  }
}
