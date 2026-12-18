"use server";

import type { PetTagStatus } from "@prisma/client";
import { prisma } from "../../../lib/prisma";
import { requireSuperAdmin } from "../../../lib/permissions";
import { PetError, createTagBatchWithId } from "../../../lib/pet/repo";
import * as inv from "../../../lib/pet/inventory";
import { manufacturingBlock, manufacturingBlockedMessage } from "../../../lib/production/creation-guard";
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

// Archivo privado (única entrega de los códigos en claro). Las celdas pasan por csvCell (sin inyección de fórmulas).
function privateExport(ref: string, label: string, kind: "LAB" | "COMMERCIAL", codes: { publicCode: string; activationCode: string }[], reissue = false) {
  const lab = kind !== "COMMERCIAL";
  return {
    filename: `${ref}-codigos-PRIVADOS${reissue ? "-REEMISION" : ""}${lab ? "-NO-VALIDO-LAB" : ""}.csv`,
    count: codes.length,
    privateCsv: inv.toCsv(["lote", "identificacion", "codigo_publico", "codigo_privado", "tipo"],
      codes.map(c => [ref, label, c.publicCode, c.activationCode, kind]),
      [...(lab ? [inv.LAB_EXPORT_NOTICE] : []), "CONFIDENCIAL: códigos privados de activación. Se entregan una sola vez y no pueden recuperarse.",
        ...(reissue ? ["REEMISIÓN: los códigos privados anteriores de estas chapitas quedaron invalidados."] : []),
        "Guárdalo de forma segura y no lo envíes junto al archivo de códigos públicos."]),
  };
}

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
    const ref = inv.batchRef(batch.id, batch.createdAt, batch.kind);
    await prisma.adminAuditLog.create({ data: { actorUserId: actorId, action: "PET_BATCH_CREATE", entityType: "PetTagBatch", entityId: batchId, metadata: JSON.stringify({ ref, kind, label: batch.label, quantity }) } });
    return { batchId, ref, ...privateExport(ref, batch.label, kind, codes) };
  });
}

// Reemisión de códigos privados de las chapitas sin activar de un lote LAB. Exige motivo; queda auditada.
export async function reissueBatch(batchId: string, reason: string) {
  return guarded(async actorId => {
    const r = await inv.reissueLabBatchCodes(id(batchId), actorId, String(reason ?? ""), prisma);
    return { ref: r.ref, ...privateExport(r.ref, r.label, r.kind, r.codes, true) };
  });
}

// E1.2: los lotes creados con el asistente de Core no entregan archivos de fabricación (CSV público, QR) hasta verificar su
// archivo privado. Los lotes históricos no tienen registro de creación del asistente y no cambian.
async function assertReleased(petTagBatchId: string) {
  const blocked = await manufacturingBlock({ petTagBatchId });
  if (blocked) throw new PetError(manufacturingBlockedMessage(blocked.ref));
}
export async function exportBatch(batchId: string) {
  return guarded(async actorId => { await assertReleased(id(batchId)); return inv.exportBatchForAdmin(batchId, actorId); });
}
export async function downloadTagQr(tagId: string) {
  return guarded(async () => {
    const tag = await prisma.petTag.findUnique({ where: { id: id(tagId) }, select: { batchId: true } });
    if (tag?.batchId) await assertReleased(tag.batchId);
    return inv.tagQrPng(tagId);
  });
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
// E1.1 · Retiro seguro de un lote completo: vista previa (sin cambios) y ejecución con confirmación exacta.
export async function previewBatchRetireAction(batchId: string) {
  return guarded(async () => ({ check: await inv.previewBatchRetirement(id(batchId), prisma) }));
}
export async function retireBatchAction(input: { batchId: string; confirmRef: string; confirmCount: number; reason: string; confirmPartial?: boolean }) {
  return guarded(async actorId => ({ result: await inv.retireBatch({ batchId: id(input?.batchId), confirmRef: String(input?.confirmRef ?? ""),
    confirmCount: Number(input?.confirmCount), reason: String(input?.reason ?? ""), confirmPartial: input?.confirmPartial === true, actorUserId: actorId }, prisma) }));
}
export async function unlockLockedTag(tagId: string, reason: string) {
  return guarded(async actorId => { await inv.unlockTag(id(tagId), actorId, String(reason ?? ""), prisma); return {}; });
}
export async function refreshOverview() {
  return guarded(async () => ({ stats: await inv.getPetAdminStats(), batches: await inv.listBatches(), audit: await inv.listPetAudit() }));
}

// Buzón simulado del Preview (etapa 9.2): SUPERADMIN, Pet disponible y compuerta del buzón (base verificada, sin
// Resend). Las acciones nunca devuelven el contenido de los mensajes.
export async function deletePreviewOutboxMessageAction(messageId: string) {
  return guarded(async () => ({ deleted: await (await import("../../../lib/email/preview-outbox")).deletePreviewOutboxMessage(id(messageId)) }));
}
export async function purgeExpiredPreviewOutboxAction() {
  return guarded(async () => {
    const outbox = await import("../../../lib/email/preview-outbox");
    const ready = await outbox.previewOutboxReady();
    if (!ready.ok) throw new PetError("Buzón simulado no disponible.");
    return { purged: await outbox.purgeExpiredPreviewOutbox() };
  });
}
