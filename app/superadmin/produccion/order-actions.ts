"use server";

// SmartNFC Core · E1.7 — acciones de las órdenes de fabricación persistentes. Cada una revalida SUPERADMIN contra la base.
// Un error interno durante la emisión puede ocurrir antes o después del commit: se responde `uncertain` y la pantalla consulta
// la clave de solicitud antes de afirmar nada. Los errores internos no exponen detalles.
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "../../../lib/permissions";
import { ProductionError } from "../../../lib/production/identity";
import { cancelOrder, findOrderByRequestKey, issueOrder, registerHandoff, releaseOrderPackage, verifyPhysicalAbsence, type IssueOrderInput } from "../../../lib/production/orders";
import type { Issue } from "../../../lib/production/pet-manifest";

type Fail = { ok: false; error: string; issues?: Issue[]; uncertain?: true };
async function guarded<T>(fn: (actorUserId: string) => Promise<T>): Promise<({ ok: true } & T) | Fail> {
  let actorUserId: string;
  try { actorUserId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  try { return { ok: true, ...(await fn(actorUserId)) }; } catch (e) {
    if (e instanceof ProductionError) return { ok: false, error: e.message, issues: e.issues.slice(0, 200) };
    console.error("[superadmin-production] error interno en órdenes", e instanceof Error ? e.name : "desconocido");
    return { ok: false, uncertain: true, error: "No se pudo confirmar el resultado de la operación. Compruébalo antes de repetirla." };
  }
}
const id = (v: unknown) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new ProductionError("Solicitud inválida."); return v; };
/** La operación ya quedó confirmada en la base: un fallo al refrescar la caché no es un error de la operación. */
const refresh = (...paths: string[]) => { for (const p of paths) try { revalidatePath(p); } catch { /* sin efecto sobre la orden */ } };

export async function issueOrderAction(input: Omit<IssueOrderInput, "actorUserId">) {
  return guarded(async actorUserId => {
    const result = await issueOrder({ batchId: id(input?.batchId), requestKey: String(input?.requestKey ?? ""), selection: input?.selection, print: input?.print, qrMmBySku: input?.qrMmBySku,
      supplier: String(input?.supplier ?? ""), notes: input?.notes == null ? null : String(input.notes), replacesOrderId: input?.replacesOrderId ? id(input.replacesOrderId) : null,
      reviewed: String(input?.reviewed ?? ""), actorUserId });
    refresh("/superadmin/produccion/ordenes", `/superadmin/produccion/lotes/${input.batchId}`);
    return { result };
  });
}

/** Tras una recarga o pérdida de conexión: ¿esta solicitud ya emitió una orden? */
export async function findOrderAction(requestKey: string) {
  return guarded(async () => ({ found: await findOrderByRequestKey(String(requestKey ?? "")) }));
}

/** Antes de descargar archivos para el proveedor. Sin este registro no hay descarga. */
export async function handoffOrderAction(orderId: string) {
  return guarded(async actorUserId => {
    const result = await registerHandoff({ id: id(orderId), actorUserId });
    refresh(`/superadmin/produccion/ordenes/${orderId}`);
    return { result };
  });
}

/** E1.8: paquete ZIP para el proveedor. La respuesta solo existe si la entrega quedó registrada. */
export async function packageOrderAction(orderId: string) {
  return guarded(async actorUserId => {
    const { filename, sha256, bytes, manifest } = await releaseOrderPackage({ id: id(orderId), actorUserId });
    refresh(`/superadmin/produccion/ordenes/${orderId}`);
    return { package: { filename, sha256, bytes, files: manifest.files.length + 1 } };
  });
}

export async function verifyPhysicalAction(input: { id: string; confirmRef: string; serials: number[]; detail: string; confirmed: boolean }) {
  return guarded(async actorUserId => {
    const result = await verifyPhysicalAbsence({ id: id(input?.id), confirmRef: String(input?.confirmRef ?? ""), serials: input?.serials, detail: String(input?.detail ?? ""), confirmed: input?.confirmed === true, actorUserId });
    refresh("/superadmin/produccion/ordenes", `/superadmin/produccion/ordenes/${input.id}`);
    return { result };
  });
}

export async function cancelOrderAction(input: { id: string; confirmRef: string; reason: string; confirmed: boolean; handedOff: boolean }) {
  return guarded(async actorUserId => {
    const result = await cancelOrder({ id: id(input?.id), confirmRef: String(input?.confirmRef ?? ""), reason: String(input?.reason ?? ""), confirmed: input?.confirmed === true, handedOff: input?.handedOff === true, actorUserId });
    refresh("/superadmin/produccion/ordenes", `/superadmin/produccion/ordenes/${input.id}`);
    return { result };
  });
}
