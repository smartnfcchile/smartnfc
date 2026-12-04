// B2 · SUPERADMIN › Comercial › Solicitudes: listado, búsqueda, filtros e indicadores básicos. Solo lectura.
import Link from "next/link";
import { notFound } from "next/navigation";
import { commercialRequestsApiEnabled } from "../../../../content/legal/commercial-requests";
import { requireSuperadminPage } from "../../access";
import { commercialRequestKpis, listAssignableUsers, listCommercialRequests } from "../../../../lib/commercial-requests/prisma-store";
import { isFictitious, productLabel } from "../../../../lib/commercial-requests/presentation";
import { FictitiousBadge, Folio, StatusBadge } from "../ui";
import { COMMERCIAL_LINES, LINE_LABELS, REQUEST_STATUSES, STATUS_LABELS, TYPE_LABELS, type CommercialLine, type RequestStatus } from "../../../../lib/commercial-requests/rules";

export const dynamic = "force-dynamic";

type SP = { q?: string; line?: string; status?: string; from?: string; to?: string };
const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T00:00:00-03:00`) : undefined);
const fmt = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });

export default async function SolicitudesPage({ searchParams }: { searchParams: Promise<SP> }) {
  await requireSuperadminPage();
  if (!commercialRequestsApiEnabled()) notFound(); // B2 deshabilitado: sin acceso a sus tablas
  const sp = await searchParams;
  const line = (COMMERCIAL_LINES as readonly string[]).includes(sp.line ?? "") ? (sp.line as CommercialLine) : undefined;
  const status = (REQUEST_STATUSES as readonly string[]).includes(sp.status ?? "") ? (sp.status as RequestStatus) : undefined;
  const to = date(sp.to); if (to) to.setDate(to.getDate() + 1);
  const [kpis, rows, users] = await Promise.all([commercialRequestKpis(), listCommercialRequests({ q: sp.q, line, status, from: date(sp.from), to }), listAssignableUsers()]);
  const owner = (id: string | null) => { if (!id) return null; const u = users.find(x => x.id === id); return u ? (u.name || u.email) : "Usuario no disponible"; };
  const anyFictitious = rows.some(r => isFictitious(r));
  const cards = [["Nuevas", kpis.nuevas], ["Abiertas", kpis.abiertas], ["Cotizaciones enviadas", kpis.cotizacionesEnviadas], ["Ganadas", kpis.ganadas], ["Perdidas", kpis.perdidas]] as const;
  const input = "rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm";
  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Comercial</p>
        <h1 className="text-2xl font-black">Solicitudes comerciales</h1>
        <p className="text-sm text-slate-500">Oportunidades de SmartNFC registradas desde las páginas comerciales. No incluye prospectos de las empresas clientes. <Link href="/superadmin/comercial/conservacion" className="text-blue-600">Conservación de datos</Link></p>
      </div>
      <ul className="grid grid-cols-2 md:grid-cols-5 gap-3">
        {cards.map(([t, n]) => <li key={t} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"><p className="text-xs text-slate-500">{t}</p><p className="text-2xl font-black">{n}</p></li>)}
      </ul>
      <form method="get" className="flex flex-wrap gap-2 items-end">
        <label className="grid text-xs gap-1">Buscar<input name="q" defaultValue={sp.q ?? ""} placeholder="Folio, cliente o empresa" maxLength={80} className={input} /></label>
        <label className="grid text-xs gap-1">Línea<select name="line" defaultValue={line ?? ""} className={input}><option value="">Todas</option>{COMMERCIAL_LINES.map(l => <option key={l} value={l}>{LINE_LABELS[l]}</option>)}</select></label>
        <label className="grid text-xs gap-1">Estado<select name="status" defaultValue={status ?? ""} className={input}><option value="">Todos</option>{REQUEST_STATUSES.map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select></label>
        <label className="grid text-xs gap-1">Desde<input type="date" name="from" defaultValue={sp.from ?? ""} className={input} /></label>
        <label className="grid text-xs gap-1">Hasta<input type="date" name="to" defaultValue={sp.to ?? ""} className={input} /></label>
        <button className="rounded-xl bg-blue-600 text-white px-4 py-2 text-sm font-bold">Filtrar</button>
        <Link href="/superadmin/comercial/solicitudes" className="px-3 py-2 text-sm text-slate-500">Limpiar</Link>
      </form>
      {anyFictitious && <p role="note" className="rounded-xl border border-dashed border-amber-500 bg-amber-50 dark:bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-200">Entorno de demostración: las solicitudes marcadas «Dato ficticio» son de prueba y no corresponden a clientes reales.</p>}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase text-slate-400"><tr><th className="p-3">Folio</th><th className="p-3">Fecha</th><th className="p-3">Línea</th><th className="p-3">Producto o solución</th><th className="p-3">Contacto</th><th className="p-3">Responsable</th><th className="p-3">Estado</th><th className="p-3"><span className="sr-only">Acciones</span></th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="p-6 text-center text-slate-500">Sin solicitudes para estos filtros.</td></tr>}
            {rows.map(r => (
              <tr key={r.id} className="border-t border-slate-100 dark:border-slate-800">
                <td className="p-3"><Folio folio={r.folio} /></td>
                <td className="p-3 whitespace-nowrap">{fmt.format(r.createdAt)}</td>
                <td className="p-3">{LINE_LABELS[r.line]}</td>
                <td className="p-3"><span className="font-medium">{productLabel(r.product)}</span><span className="block text-xs text-slate-500">{TYPE_LABELS[r.type]}</span></td>
                <td className="p-3">{r.contactName}{r.organization ? <span className="block text-xs text-slate-500">{r.organization}</span> : null}{isFictitious(r) && <span className="block mt-1"><FictitiousBadge /></span>}</td>
                <td className="p-3">{owner(r.assignedToUserId) ?? <span className="text-slate-400">Sin responsable</span>}</td>
                <td className="p-3"><StatusBadge status={r.status} /></td>
                <td className="p-3 text-right"><Link href={`/superadmin/comercial/solicitudes/${r.id}`} className="inline-block whitespace-nowrap rounded-xl border border-blue-600 px-3 py-1 text-xs font-bold text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-500/10">Ver detalle</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 50 && <p className="text-xs text-slate-500">Se muestran las 50 más recientes; usa los filtros para acotar.</p>}
    </div>
  );
}
