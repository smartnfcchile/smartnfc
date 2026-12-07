// C3a · SUPERADMIN › Pedidos: listado de pedidos públicos sin pago (confirmación manual). Solo lectura.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadminPage } from "../access";
import { listOrders, storageSummary } from "../../../lib/orders/service";
import { ORDER_STATUSES, ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, PRODUCTION_STATUS_LABELS, ordersEnabled, type OrderStatus } from "../../../lib/orders/rules";
import { formatCLP } from "../../../lib/commercial/public-offers";
import { Chip } from "./ui";

export const dynamic = "force-dynamic";
const fmt = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });

export default async function PedidosPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  await requireSuperadminPage();
  if (!ordersEnabled()) notFound();
  const sp = await searchParams;
  const status = (ORDER_STATUSES as readonly string[]).includes(sp.status ?? "") ? (sp.status as OrderStatus) : undefined;
  const [rows, sum] = await Promise.all([listOrders({ q: sp.q, status }), storageSummary()]);
  const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
  const input = "rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm";
  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Ventas</p>
        <h1 className="text-2xl font-black">Pedidos</h1>
        <p className="text-sm text-slate-500">Pedidos como invitado, sin pago. Confirmar un pedido no significa que esté pagado; fabricar exige pago, archivos completos, QR definitivo y diseño aprobado.</p>
        <Link href="/superadmin/pedidos/despacho" className="text-sm font-bold text-blue-600">Configurar despacho y retiro →</Link>
      </div>
      {sum.files > 0 && <ul className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {([["Archivos guardados", String(sum.files)], ["Peso original", kb(sum.originalBytes)], ["Peso guardado", kb(sum.storedBytes)], ["Ahorro", `${sum.savedPct} % (${kb(sum.savedBytes)})`]] as const).map(([t, v]) => <li key={t} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"><p className="text-xs text-slate-500">{t}</p><p className="text-xl font-black">{v}</p></li>)}
      </ul>}
      <form method="get" className="flex flex-wrap gap-2 items-end">
        <label className="grid text-xs gap-1">Buscar<input name="q" defaultValue={sp.q ?? ""} placeholder="Número o comprador" maxLength={40} className={input} /></label>
        <label className="grid text-xs gap-1">Estado<select name="status" defaultValue={status ?? ""} className={input}><option value="">Todos</option>{ORDER_STATUSES.map(s => <option key={s} value={s}>{ORDER_STATUS_LABELS[s]}</option>)}</select></label>
        <button className="rounded-xl bg-blue-600 text-white px-4 py-2 text-sm font-bold">Filtrar</button>
        <Link href="/superadmin/pedidos" className="px-3 py-2 text-sm text-slate-500">Limpiar</Link>
      </form>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Pedido</th><th className="p-3">Fecha</th><th className="p-3">Comprador</th><th className="p-3">Unidades</th><th className="p-3">Subtotal</th><th className="p-3">Archivos</th><th className="p-3">Estados</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={7} className="p-6 text-center text-slate-500">Sin pedidos para estos filtros.</td></tr>}
            {rows.map(r => {
              const got = r.assets.filter(a => a.status === "RECEIVED").length;
              return (
                <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800 align-top">
                  <td className="p-3"><Link href={`/superadmin/pedidos/${r.id}`} className="font-mono font-bold text-blue-600">{r.number}</Link></td>
                  <td className="p-3 whitespace-nowrap">{fmt.format(r.createdAt)}</td>
                  <td className="p-3">{r.buyerName}{r.fictitious && <span className="block mt-1"><Chip tone="amber">Dato ficticio</Chip></span>}</td>
                  <td className="p-3">{r.lines.reduce((a, l) => a + l.quantity, 0)}</td>
                  <td className="p-3 whitespace-nowrap">{formatCLP(r.productsSubtotalClp)}<span className="block text-xs text-slate-500">{r.totalClp === null ? "Despacho por definir" : `Total ${formatCLP(r.totalClp)}`}</span></td>
                  <td className="p-3">{r.assets.length ? <Chip tone={got === r.assets.length ? "green" : "red"}>{got}/{r.assets.length}</Chip> : "—"}</td>
                  <td className="p-3 space-y-1"><Chip tone={r.status === "CANCELLED" ? "red" : r.status === "RECEIVED" ? "amber" : "blue"}>{ORDER_STATUS_LABELS[r.status]}</Chip> <Chip tone={r.paymentStatus === "PAID" ? "green" : "slate"}>{PAYMENT_STATUS_LABELS[r.paymentStatus]}</Chip> <Chip tone="slate">{PRODUCTION_STATUS_LABELS[r.productionStatus]}</Chip></td>
                </tr>);
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
