"use server";

import type { PetTagStatus } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { requireSuperAdmin } from "../../../lib/permissions";
import { PetError, createTagBatchWithId } from "../../../lib/pet/repo";
import * as inv from "../../../lib/pet/inventory";
import { PET_UNAVAILABLE, isProductionDeployment, petAvailable } from "../../../lib/pet/flags";

// Cada acción revalida SUPERADMIN contra la base antes de operar (getCurrentUserContext + rol).
// No hay acciones de edición de tutores ni de suplantación.
type Fail = { ok: false; error: string };
async function guarded<T>(fn: (actorId: string) => Promise<T>): Promise<({ ok: true } & T) | Fail> {
  let actorId: string;
  try { actorId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  if (!(await petAvailable())) return { ok: false, error: PET_UNAVAILABLE };
  try { return { ok: true, ...(await fn(actorId)) }; } catch (e) {
    if (e instanceof PetError) return { ok: false, error: e.message };
    console.error("[superadmin-pet] error interno", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: "No se pudo completar la operación." };
  }
}
const id = (v: unknown) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new PetError("Solicitud inválida."); return v; };
const STATUSES: PetTagStatus[] = ["UNASSIGNED", "ACTIVE", "SUSPENDED", "REPLACED", "RETIRED"];
const MAX_LAB_BATCH = 1000;

// Genera un lote. Es el ÚNICO momento en que existen los códigos privados en claro: se devuelven una vez
// en el CSV privado y solo su HMAC queda en la base. La auditoría no incluye códigos.
export async function createBatch(input: { label: string; quantity: number; kind?: "LAB" | "COMMERCIAL" }) {
  return guarded(async actorId => {
    const quantity = Math.floor(Number(input?.quantity));
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > MAX_LAB_BATCH) throw new PetError(`La cantidad debe estar entre 1 y ${MAX_LAB_BATCH}.`);
    // COMMERCIAL solo en producción (también se valida en createTagBatchWithId). Por defecto, LAB.
    const kind = input?.kind === "COMMERCIAL" ? "COMMERCIAL" : "LAB";
    if (kind === "COMMERCIAL" && !isProductionDeployment()) throw new PetError("Los lotes comerciales solo pueden generarse en producción.");
    const { batchId, codes } = await createTagBatchWithId({ label: String(input?.label ?? ""), quantity, createdByUserId: actorId, kind });
    const batch = await prisma.petTagBatch.findUniqueOrThrow({ where: { id: batchId } });
    const ref = inv.batchRef(batch.id, batch.createdAt, batch.kind), lab = inv.isLabBatch(batch);
    await prisma.adminAuditLog.create({ data: { actorUserId: actorId, action: "PET_BATCH_CREATE", entityType: "PetTagBatch", entityId: batchId, metadata: JSON.stringify({ ref, kind, label: batch.label, quantity }) } });
    return { batchId, ref, filename: `${ref}-codigos-PRIVADOS${lab ? "-NO-VALIDO-LAB" : ""}.csv`, privateCsv: inv.toCsv(["lote", "identificacion", "codigo_publico", "codigo_privado", "tipo"],
      codes.map(c => [ref, batch.label, c.publicCode, c.activationCode, kind]),
      [...(lab ? [inv.LAB_EXPORT_NOTICE] : []), "CONFIDENCIAL: códigos privados de activación. Se entregan una sola vez y no pueden recuperarse.", "Guárdalo de forma segura y no lo envíes junto al archivo de códigos públicos."]) };
  });
}

export async function exportBatch(batchId: string) {
  return guarded(async () => inv.exportBatchPublic(id(batchId)));
}
export async function downloadTagQr(tagId: string) {
  return guarded(async () => inv.tagQrPng(id(tagId)));
}
export async function findTags(filters: inv.TagFilters) {
  return guarded(async () => inv.searchTags({
    q: typeof filters?.q === "string" ? filters.q : "", status: STATUSES.includes(filters?.status as PetTagStatus) ? filters.status : "",
    batchId: filters?.batchId ? id(filters.batchId) : undefined, locked: filters?.locked === true, page: Number(filters?.page) || 1,
  }));
}
export async function retireTag(tagId: string, reason: string) {
  return guarded(async actorId => { await inv.retireUnassignedTag(id(tagId), actorId, String(reason ?? ""), prisma); return {}; });
}
export async function unlockLockedTag(tagId: string, reason: string) {
  return guarded(async actorId => { await inv.unlockTag(id(tagId), actorId, String(reason ?? ""), prisma); return {}; });
}
export async function refreshOverview() {
  return guarded(async () => ({ stats: await inv.getPetAdminStats(), batches: await inv.listBatches(), audit: await inv.listPetAudit() }));
}
