// D1 · Configuración de entrega de pedidos públicos (SUPERADMIN). Ningún valor viene precargado: retiro, despacho local y
// nacional quedan deshabilitados hasta configurarlos. No se inventan direcciones ni tarifas.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadminPage } from "../../access";
import { ordersEnabled } from "../../../../lib/orders/rules";
import { getDeliverySettings } from "../../../../lib/orders/delivery-service";
import { DEFAULT_QUOTE_VALIDITY_DAYS, DELIVERY_LIMITS, deliveryOptionsFrom } from "../../../../lib/orders/delivery";
import { deliverySettingsAction } from "../actions";
import { Chip } from "../ui";

export const dynamic = "force-dynamic";
const box = "rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3";
const field = "rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm w-full";

export default async function DespachoPage({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireSuperadminPage();
  if (!ordersEnabled()) notFound();
  const [s, sp] = await Promise.all([getDeliverySettings(), searchParams]);
  const live = deliveryOptionsFrom(s);
  const state = (on: boolean) => <Chip tone={on ? "green" : "slate"}>{on ? "Habilitado" : "Deshabilitado"}</Chip>;
  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <Link href="/superadmin/pedidos" className="text-sm text-blue-600">← Pedidos</Link>
        <h1 className="text-2xl font-black">Despacho y retiro</h1>
        <p className="text-sm text-slate-500">Lo que no esté completo no se ofrece en el checkout. Los costos son con IVA incluido. El despacho nacional se cotiza en cada pedido.</p>
      </div>
      {sp.error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">{sp.error}</p>}
      {sp.ok && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-800">Configuración guardada.</p>}
      <form action={deliverySettingsAction} className="space-y-4">
        <section className={box}>
          <div className="flex items-center gap-2"><h2 className="font-black">Retiro presencial (gratis)</h2>{state(live.pickup.enabled)}</div>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="pickupEnabled" defaultChecked={s?.pickupEnabled} />Ofrecer retiro presencial</label>
          <label className="grid gap-1 text-sm">Dirección de retiro<input name="pickupAddress" maxLength={DELIVERY_LIMITS.address} defaultValue={s?.pickupAddress ?? ""} className={field} /></label>
          <label className="grid gap-1 text-sm">Horario<input name="pickupHours" maxLength={DELIVERY_LIMITS.hours} defaultValue={s?.pickupHours ?? ""} className={field} /></label>
        </section>
        <section className={box}>
          <div className="flex items-center gap-2"><h2 className="font-black">Despacho local (tarifa fija)</h2>{state(live.local.enabled)}</div>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="localEnabled" defaultChecked={s?.localEnabled} />Ofrecer despacho local</label>
          <label className="grid gap-1 text-sm">Tarifa (CLP, IVA incluido)<input name="localCostClp" inputMode="numeric" defaultValue={s?.localCostClp ?? ""} className={field} /></label>
          <label className="grid gap-1 text-sm">Comunas cubiertas (una por línea)<textarea name="localCommunes" rows={4} defaultValue={(s?.localCommunes ?? []).join("\n")} className={field} /></label>
          <label className="grid gap-1 text-sm">Plazo (opcional)<input name="localLeadTime" maxLength={DELIVERY_LIMITS.leadTime} defaultValue={s?.localLeadTime ?? ""} className={field} /></label>
        </section>
        <section className={box}>
          <div className="flex items-center gap-2"><h2 className="font-black">Despacho nacional (cotizado)</h2>{state(live.shipping.enabled)}</div>
          <label className="flex gap-2 text-sm"><input type="checkbox" name="nationalEnabled" defaultChecked={s ? s.nationalEnabled : true} />Ofrecer despacho nacional cotizado por pedido</label>
          <label className="grid gap-1 text-sm">Vigencia de la cotización y del enlace privado (días, {DELIVERY_LIMITS.validityMin}–{DELIVERY_LIMITS.validityMax})<input name="quoteValidityDays" inputMode="numeric" defaultValue={s?.quoteValidityDays ?? DEFAULT_QUOTE_VALIDITY_DAYS} className={field} /></label>
          <p className="text-xs text-slate-500">El transportista y el costo se asignan en cada pedido. Mientras no haya configuración guardada, el despacho nacional se ofrece como «por cotizar».</p>
        </section>
        <button className="rounded-xl bg-blue-600 text-white px-4 py-2 text-sm font-bold">Guardar configuración</button>
      </form>
    </div>
  );
}
