"use server";

// SmartNFC Core · E1.2 — acciones del asistente de creación de lotes comerciales.
// Cada acción revalida SUPERADMIN contra la base antes de operar (ocultar enlaces no autoriza). Errores controlados; los
// internos no exponen detalles. La respuesta de una creación nueva contiene el archivo privado UNA sola vez: nunca se
// registra. La recuperación tras una interrupción solo devuelve la referencia y el estado; la verificación del archivo
// recibe únicamente su huella SHA-256, nunca su contenido.
import { revalidatePath } from "next/cache";
import { requireSuperAdmin } from "../../../lib/permissions";
import { ProductionError } from "../../../lib/production/identity";
import { confirmPrivateFile, createCommercialBatch, findCreationByRequestKey, type PlanLineInput } from "../../../lib/production/new-batch";
import { previewCoreBatchRetirement, retireCoreBatch } from "../../../lib/production/retire-batch";
import type { CoreRetireInput } from "../../../lib/production/retire-rules";

type Fail = { ok: false; error: string };
async function guarded<T>(fn: (actorUserId: string) => Promise<T>, internal = "No se pudo completar la operación."): Promise<({ ok: true } & T) | Fail> {
  let actorUserId: string;
  try { actorUserId = (await requireSuperAdmin()).id; } catch { return { ok: false, error: "Permisos insuficientes." }; }
  try { return { ok: true, ...(await fn(actorUserId)) }; } catch (e) {
    if (e instanceof ProductionError) return { ok: false, error: e.message };
    console.error("[superadmin-production] error interno en el asistente de lotes", e instanceof Error ? e.name : "desconocido");
    return { ok: false, error: internal };
  }
}
const id = (v: unknown) => { if (typeof v !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(v)) throw new ProductionError("Solicitud inválida."); return v; };

/**
 * Crea el lote. Errores controlados (validación, SKU, clave reutilizada) ocurren ANTES de crear nada. Un error interno
 * puede ocurrir antes o después de confirmar la transacción: entonces se responde `uncertain` (nunca «no se creó») y el
 * asistente consulta la solicitud antes de decir nada. Un fallo al refrescar la caché después del commit no es un error.
 */
export async function createCommercialBatchAction(input: { line: string; label: string; notes?: string | null; lines: PlanLineInput[]; requestKey: string }) {
  let actorUserId: string;
  try { actorUserId = (await requireSuperAdmin()).id; } catch { return { ok: false as const, error: "Permisos insuficientes." }; }
  let result;
  try {
    result = await createCommercialBatch({ line: String(input?.line ?? ""), label: String(input?.label ?? ""), notes: input?.notes ?? null,
      lines: Array.isArray(input?.lines) ? input.lines : [], requestKey: String(input?.requestKey ?? ""), actorUserId });
  } catch (e) {
    if (e instanceof ProductionError) return { ok: false as const, error: e.message };
    console.error("[superadmin-production] error interno al crear lote", e instanceof Error ? e.name : "desconocido");
    return { ok: false as const, uncertain: true as const, error: "No se pudo confirmar el resultado de la creación. Se comprobará si el lote existe antes de continuar." };
  }
  try { revalidatePath("/superadmin/produccion/lotes"); } catch { /* el lote ya está creado: refrescar la lista no es crítico */ }
  return { ok: true as const, result };
}

/** Tras una recarga o una pérdida de conexión: ¿esta solicitud ya creó un lote? Solo referencia y estado, sin códigos. */
export async function findCreationAction(requestKey: string) {
  return guarded(async () => ({ creation: await findCreationByRequestKey(String(requestKey ?? "")) }));
}

/**
 * Confirma que el propietario tiene el archivo privado ORIGINAL GUARDADO: recibe SOLO la huella SHA-256 que el navegador
 * calcula del archivo que el usuario selecciona desde su equipo (nunca su contenido ni la copia en memoria).
 */
export async function confirmPrivateFileAction(input: { batchId: string; fileSha256: string }) {
  return guarded(async actorUserId => {
    const r = await confirmPrivateFile({ batchId: id(input?.batchId), fileSha256: String(input?.fileSha256 ?? ""), actorUserId });
    revalidatePath("/superadmin/produccion/lotes/nuevo");
    return r;
  });
}

// E1.9 · Retiro definitivo de un lote registrado en Core: vista previa (sin cambios) y ejecución con confirmación exacta.
export async function previewRetireCoreBatchAction(batchId: string) {
  return guarded(async () => ({ preview: await previewCoreBatchRetirement(id(batchId)) }), "No se pudo cargar la vista previa.");
}
export async function retireCoreBatchAction(input: CoreRetireInput): Promise<{ ok: true; result: Awaited<ReturnType<typeof retireCoreBatch>> } | (Fail & { issues?: string[] })> {
  let issues: string[] = [];
  const r = await guarded(async actorUserId => {
    try {
      return { result: await retireCoreBatch({ batchId: id(input?.batchId), confirmRef: String(input?.confirmRef ?? ""), confirmCount: Number(input?.confirmCount), cause: input?.cause,
        reason: String(input?.reason ?? ""), pieces: String(input?.pieces ?? ""), searched: input?.searched === true, notExposed: input?.notExposed === true, noneDelivered: input?.noneDelivered === true,
        confirmPartial: input?.confirmPartial === true, understood: input?.understood === true, actorUserId }) };
    } catch (e) { if (e instanceof ProductionError) issues = e.issues.map(i => i.message); throw e; }
  }, "No se pudo confirmar el resultado. Recarga la página y revisa si el lote aparece como retirado antes de repetir.");
  if (!r.ok) return { ...r, issues };
  // El retiro ya quedó confirmado: un fallo al refrescar la caché no es un error de la operación.
  try { for (const p of ["/superadmin/produccion/lotes", `/superadmin/produccion/lotes/${input.batchId}`, "/superadmin/mascotas"]) revalidatePath(p); } catch { /* no crítico */ }
  return r;
}
