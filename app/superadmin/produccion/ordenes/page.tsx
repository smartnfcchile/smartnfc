import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../lib/permissions";
import { listOrders } from "../../../../lib/production/orders";
import { chileDateTime } from "../../../../lib/production/time";
import { ORDER_STATUS, btnGhost, card } from "../ui";

export const metadata: Metadata = { title: "Órdenes de fabricación", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// SmartNFC Core · E1.7 — historial de órdenes de fabricación emitidas. Solo SUPERADMIN.
export default async function OrdenesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireSuperAdmin();
  const q = await searchParams;
  const batchId = typeof q.lote === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(q.lote) ? q.lote : undefined;
  const status = q.estado === "ISSUED" || q.estado === "CANCELLED" ? q.estado : undefined;
  const asked = Number(q.pagina);
  const r = await listOrders({ batchId, status, page: Number.isSafeInteger(asked) && asked > 0 && asked < 100_000 ? asked : 1 });
  const href = (o: { estado?: string; pagina?: number }) => {
    const p = new URLSearchParams();
    if (batchId) p.set("lote", batchId);
    if (o.estado) p.set("estado", o.estado);
    if (o.pagina && o.pagina > 1) p.set("pagina", String(o.pagina));
    return `/superadmin/produccion/ordenes${p.size ? `?${p}` : ""}`;
  };
  return <div className="space-y-6">
    <header>
      <Link href={batchId ? `/superadmin/produccion/lotes/${batchId}` : "/superadmin/produccion"} className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← {batchId ? "Detalle del lote" : "Producción"}</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Fabricación</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Órdenes de fabricación{batchId ? " del lote" : ""}</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">Cada orden conserva las especificaciones, tamaños de QR y unidades con que se emitió. Para emitir una nueva, abre el lote y elige «Preparar orden de fabricación».</p>
    </header>
    <section className={card}>
      <nav aria-label="Filtrar por estado" className="flex flex-wrap gap-2">
        {([[undefined, "Todas"], ["ISSUED", "Vigentes"], ["CANCELLED", "Canceladas"]] as const).map(([v, t]) =>
          <Link key={t} href={href({ estado: v })} aria-current={status === v ? "page" : undefined} className={`${btnGhost} ${status === v ? "border-blue-500 bg-blue-50 dark:bg-blue-950" : ""}`}>{t}</Link>)}
      </nav>
      {!r.orders.length ? <p className="mt-4 text-sm text-slate-500">No hay órdenes para mostrar.</p> :
        <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr>
            <th className="py-2 pr-3">Orden</th><th className="py-2 pr-3">Estado</th><th className="py-2 pr-3">Emitida</th><th className="py-2 pr-3">Lote</th><th className="py-2 pr-3">Proveedor</th><th className="py-2 pr-3">Unidades</th><th className="py-2">SKU</th></tr></thead>
          <tbody className="divide-y divide-slate-100 align-top dark:divide-slate-800">{r.orders.map(o => <tr key={o.id}>
            <td className="py-2 pr-3 font-mono text-xs"><Link className="font-bold text-blue-700 hover:underline dark:text-blue-400" href={`/superadmin/produccion/ordenes/${o.id}`}>{o.orderRef}</Link>{o.demo && <span className="ml-2 rounded bg-red-600 px-1.5 py-0.5 font-sans text-[10px] font-bold text-white">DEMO</span>}</td>
            <td className="py-2 pr-3"><span className={`rounded px-1.5 py-0.5 text-xs font-bold ${ORDER_STATUS[o.status].cls}`}>{ORDER_STATUS[o.status].text}</span>{o.held > 0 && <span className="mt-1 block text-xs font-bold text-amber-700 dark:text-amber-400">{o.held} unidad(es) retenida(s)</span>}</td>
            <td className="py-2 pr-3 text-xs">{chileDateTime(o.issuedAt)}</td>
            <td className="py-2 pr-3 font-mono text-xs">{o.batchRef}</td>
            <td className="py-2 pr-3">{o.supplier}</td>
            <td className="py-2 pr-3 font-bold">{o.totalUnits}</td>
            <td className="py-2 font-mono text-xs">{o.skus.map(s => `${s.sku} × ${s.quantity}`).join(" · ")}</td>
          </tr>)}</tbody></table></div>}
      {r.pages > 1 && <p className="mt-4 flex items-center gap-3 text-xs font-bold">
        {r.page > 1 && <Link className="text-blue-700 hover:underline dark:text-blue-400" href={href({ estado: status, pagina: r.page - 1 })}>← Más recientes</Link>}
        <span>Página {r.page} de {r.pages} · {r.total} órdenes</span>
        {r.page < r.pages && <Link className="text-blue-700 hover:underline dark:text-blue-400" href={href({ estado: status, pagina: r.page + 1 })}>Más antiguas →</Link>}
      </p>}
    </section>
  </div>;
}
