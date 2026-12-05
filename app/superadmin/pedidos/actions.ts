"use server";
// C3a · Acciones de SUPERADMIN sobre pedidos públicos. Autorización en servidor en cada acción; historial y auditoría
// en la misma transacción que el cambio. No existe acción de pago en C3a: el pago se integra en C3b.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "../../../lib/permissions";
import { acceptLowResolution, changeOrderStatus, changeProduction, reviewLineDesign } from "../../../lib/orders/service";
import { ORDER_STATUSES, PRODUCTION_STATUSES, ordersEnabled, type OrderStatus, type ProductionStatus } from "../../../lib/orders/rules";

const str = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" ? v : ""; };
const ID = /^[a-z0-9]{10,40}$/i;

async function run(id: string, op: (actorId: string) => Promise<void>) {
  const actor = await requireSuperAdmin();
  if (!ordersEnabled() || !ID.test(id)) throw new Error("Pedido no válido.");
  let error = "";
  try { await op(actor.id); } catch (e) { error = e instanceof Error ? e.message : "No se pudo guardar."; }
  revalidatePath("/superadmin/pedidos");
  redirect(`/superadmin/pedidos/${id}${error ? `?error=${encodeURIComponent(error.slice(0, 400))}` : "?ok=1"}`);
}

export async function orderStatusAction(form: FormData) {
  const id = str(form, "id"), to = str(form, "status");
  await run(id, async actor => {
    if (!(ORDER_STATUSES as readonly string[]).includes(to)) throw new Error("Estado no válido.");
    await changeOrderStatus(actor, id, to as OrderStatus, str(form, "note"));
  });
}

export async function productionAction(form: FormData) {
  const id = str(form, "id"), to = str(form, "production");
  await run(id, async actor => {
    if (!(PRODUCTION_STATUSES as readonly string[]).includes(to)) throw new Error("Estado no válido.");
    await changeProduction(actor, id, to as ProductionStatus);
  });
}

export async function designReviewAction(form: FormData) {
  const id = str(form, "id"), lineId = str(form, "lineId"), decision = str(form, "decision");
  await run(id, async actor => {
    if (!ID.test(lineId) || (decision !== "APPROVED" && decision !== "CHANGES_REQUESTED")) throw new Error("Revisión no válida.");
    await reviewLineDesign(actor, lineId, decision, str(form, "note"));
  });
}

export async function acceptResolutionAction(form: FormData) {
  const id = str(form, "id"), assetId = str(form, "assetId");
  await run(id, async actor => {
    if (!ID.test(assetId)) throw new Error("Imagen no válida.");
    await acceptLowResolution(actor, assetId);
  });
}
