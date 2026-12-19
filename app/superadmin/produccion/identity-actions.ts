"use server";

// SmartNFC Core · P1 — acciones de Superadmin para lotes de fabricación, unidades y catálogo físico.
// Cada acción revalida SUPERADMIN contra la base (requireSuperAdmin) antes de operar; ocultar enlaces no autoriza.
// Los mensajes de error son controlados; los errores internos no exponen detalles ni contenido de archivos.
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "../../../lib/permissions";
import { prisma } from "../../../lib/prisma";
import { ProductionError, applySkuAssignment, getOrderSnapshot, importPetManifest, previewSkuAssignment, regenerateManifest, type Selection } from "../../../lib/production/identity";
import { getOrderGate } from "../../../lib/production/orders";
import { createSku, setSkuActive, updateSku, type SkuInput } from "../../../lib/production/catalog";
import type { Issue } from "../../../lib/production/pet-manifest";
import { manufacturingBlock, manufacturingBlockedMessage } from "../../../lib/production/creation-guard";

type Fail = { ok: false; error: string; issues?: Issue[] };
async function guarded<T>(fn: (actorId: string) => Promise<T>): Promise<({ ok: true } & T) | Fail> {
  let actorId: string;
  try { actorId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  try { return { ok: true, ...(await fn(actorId)) }; } catch (e) {
    if (e instanceof ProductionError) return { ok: false, error: e.message, issues: e.issues.slice(0, 200) };
    console.error("[superadmin-production] error interno", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: "No se pudo completar la operación." };
  }
}
const id = (v: unknown) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new ProductionError("Solicitud inválida."); return v; };
const skuId = (v: unknown) => (v === null || v === "" ? null : id(v));
/** E1.2: un lote creado con el asistente no entrega archivos de fabricación sin el archivo privado verificado. */
async function releasedForManufacturing(batchId: string) {
  const blocked = await manufacturingBlock({ productionBatchId: batchId });
  if (blocked) throw new ProductionError(manufacturingBlockedMessage(blocked.ref));
  return batchId;
}

export async function importManifestAction(manifestText: string, approvedSha256: string) {
  return guarded(async actorUserId => {
    const result = await importPetManifest({ manifestText: String(manifestText ?? ""), approvedSha256: String(approvedSha256 ?? ""), actorUserId });
    revalidatePath("/superadmin/produccion/lotes");
    return { result };
  });
}

export async function regenerateManifestAction(batchId: string) {
  return guarded(async actorUserId => {
    const manifest = await regenerateManifest(await releasedForManufacturing(id(batchId)));
    // E1.8: el manifiesto es de uso interno (generador de tarjetas e integridad), no un archivo para el proveedor. Queda constancia.
    await prisma.adminAuditLog.create({ data: { actorUserId, action: "PRODUCTION_MANIFEST_EXPORT", entityType: "ProductionBatch", entityId: batchId, metadata: JSON.stringify({ ref: manifest.ref, sha256: manifest.sha256 }) } });
    return { manifest };
  });
}

/** P2b: instantánea de solo lectura para emitir o contrastar una orden de fabricación (sin códigos privados). */
export async function orderSnapshotAction(batchId: string) {
  return guarded(async () => {
    const snapshot = await getOrderSnapshot(await releasedForManufacturing(id(batchId)));
    if (!snapshot) throw new ProductionError("Lote de fabricación no encontrado.");
    return { snapshot, gate: await getOrderGate(batchId) };
  });
}

export async function previewSkuAction(batchId: string, selection: Selection, targetSkuId: string | null) {
  return guarded(async () => ({ plan: await previewSkuAssignment(id(batchId), selection, skuId(targetSkuId)) }));
}

export async function applySkuAction(batchId: string, selection: Selection, targetSkuId: string | null, token: string) {
  return guarded(async actorUserId => {
    const plan = await applySkuAssignment({ batchId: id(batchId), selection, targetSkuId: skuId(targetSkuId), token: String(token ?? ""), actorUserId });
    revalidatePath(`/superadmin/produccion/lotes/${plan.batchId}`);
    return { plan };
  });
}

export async function createSkuAction(input: SkuInput) {
  return guarded(async actorUserId => { const sku = await createSku(input, actorUserId); revalidatePath("/superadmin/produccion/catalogo"); return { sku }; });
}

export async function updateSkuAction(skuIdValue: string, input: SkuInput) {
  return guarded(async actorUserId => { const sku = await updateSku(id(skuIdValue), input, actorUserId); revalidatePath("/superadmin/produccion/catalogo"); return { sku }; });
}

export async function setSkuActiveAction(skuIdValue: string, active: boolean) {
  return guarded(async actorUserId => { const sku = await setSkuActive(id(skuIdValue), active === true, actorUserId); revalidatePath("/superadmin/produccion/catalogo"); return { sku }; });
}
