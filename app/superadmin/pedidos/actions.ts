"use server";
// C3a · Acciones de SUPERADMIN sobre pedidos públicos. Autorización en servidor en cada acción; historial y auditoría
// en la misma transacción que el cambio. No existe acción de pago en C3a: el pago se integra en C3b.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "../../../lib/permissions";
import { acceptLowResolution, changeOrderStatus, changeProduction, reviewLineDesign } from "../../../lib/orders/service";
import { DELIVERY_LIMITS, cleanDeliverySettings } from "../../../lib/orders/delivery";
import { regenerateReviewLink, saveDeliverySettings, setCarrier, setShippingQuote } from "../../../lib/orders/delivery-service";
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

// ---------- D1 · Despacho y total definitivo ----------

/** Cotiza el despacho nacional: costo, transportista y nueva versión del total (invalida la aceptación anterior). */
export async function shippingQuoteAction(form: FormData) {
  const id = str(form, "id");
  await run(id, async actor => {
    const cost = Number(str(form, "cost").replace(/[.\s$]/g, ""));
    const expectedVersion = Number(str(form, "version"));
    if (!Number.isInteger(cost) || cost < 0 || cost > DELIVERY_LIMITS.costMax) throw new Error("Indica un costo de despacho válido (pesos, IVA incluido).");
    if (!Number.isInteger(expectedVersion)) throw new Error("Solicitud no válida.");
    await setShippingQuote(actor, id, { costClp: cost, carrier: str(form, "carrier"), expectedVersion });
  });
}
export async function carrierAction(form: FormData) {
  const id = str(form, "id");
  await run(id, actor => setCarrier(actor, id, str(form, "carrier")));
}
export async function reviewLinkAction(form: FormData) {
  const id = str(form, "id");
  await run(id, actor => regenerateReviewLink(actor, id));
}
/** Configuración de entrega: lo incompleto no se puede habilitar. */
export async function deliverySettingsAction(form: FormData) {
  const actor = await requireSuperAdmin();
  const raw: Record<string, unknown> = {};
  for (const k of ["pickupEnabled", "pickupAddress", "pickupHours", "localEnabled", "localCostClp", "localCommunes", "localLeadTime", "nationalEnabled", "quoteValidityDays"]) raw[k] = str(form, k).slice(0, 4000);
  const v = cleanDeliverySettings(raw);
  let error = "";
  if (!v.ok) error = v.errors.join(" ");
  else { try { await saveDeliverySettings(actor.id, v.value); } catch { error = "No se pudo guardar la configuración."; } }
  revalidatePath("/superadmin/pedidos/despacho");
  redirect(`/superadmin/pedidos/despacho${error ? `?error=${encodeURIComponent(error.slice(0, 400))}` : "?ok=1"}`);
}
