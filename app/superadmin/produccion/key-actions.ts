"use server";

// SmartNFC Core · E1.4 — autorización y revocación de claves de tarjetas de PRODUCCIÓN. Solo recibe el registro
// PÚBLICO de la ceremonia (keyId y huellas); nunca la clave, sus respaldos ni contraseñas. Revalida SUPERADMIN.
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "../../../lib/permissions";
import { MAX_KEY_REGISTRATION_BYTES } from "../../../lib/production/card-key-registration";
import * as reg from "../../../lib/production/card-key-registry";
import { ProductionError } from "../../../lib/production/identity";

type Fail = { ok: false; error: string };
async function guarded<T>(fn: (actorId: string) => Promise<T>): Promise<({ ok: true } & T) | Fail> {
  let actorId: string;
  try { actorId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  try { return { ok: true, ...(await fn(actorId)) }; } catch (e) {
    if (e instanceof ProductionError) return { ok: false, error: e.message };
    console.error("[superadmin-card-keys] error interno", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: "No se pudo completar la operación." };
  }
}
const text = (v: unknown) => { if (typeof v !== "string" || !v.trim() || v.length > MAX_KEY_REGISTRATION_BYTES) throw new ProductionError("Archivo de registro inválido o demasiado grande."); return v; };
const short = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

export async function previewKeyRegistrationAction(registrationText: string) {
  return guarded(async () => {
    const p = await reg.previewKeyRegistration(text(registrationText));
    return { keyId: p.registration.keyId, label: p.registration.label, keyCreatedAt: p.registration.keyCreatedAt, backups: p.registration.backups,
      responsible: p.registration.ceremony.responsible, witness: p.registration.ceremony.witness, toolVersion: p.registration.ceremony.toolVersion,
      buildSha256: p.registration.ceremony.buildSha256, sha256: p.sha256, existing: p.existing };
  });
}

export async function authorizeCardKeyAction(registrationText: string, confirmKeyId: string) {
  return guarded(async actorUserId => {
    const r = await reg.authorizeCardKey({ registrationText: text(registrationText), confirmKeyId: short(confirmKeyId, 40), actorUserId });
    revalidatePath("/superadmin/produccion/claves");
    return r;
  });
}

export async function revokeCardKeyAction(keyId: string, confirmKeyId: string, reason: string) {
  return guarded(async actorUserId => {
    const r = await reg.revokeCardKey({ keyId: short(keyId, 40), confirmKeyId: short(confirmKeyId, 40), reason: short(reason, 300), actorUserId });
    revalidatePath("/superadmin/produccion/claves");
    return r;
  });
}
