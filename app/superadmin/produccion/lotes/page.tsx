import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../lib/permissions";
import { listProductionBatches } from "../../../../lib/production/identity";
import { chileDateTime } from "../../../../lib/production/time";
import { retiredBatchIds } from "../../../../lib/production/batch-retired";
import { BATCH_STATUS, card } from "../ui";
import RegistrarLote from "./RegistrarLote";

export const metadata: Metadata = { title: "Lotes de fabricación", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// SmartNFC Core · P1. Solo SUPERADMIN (el layout y esta página lo verifican; las acciones también).
export default async function LotesPage() {
  await requireSuperAdmin();
  const batches = await listProductionBatches();
  const retired = await retiredBatchIds();
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Producción</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Identidad de productos</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Lotes registrados</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
        Cada lote se registra desde su manifiesto de fabricación aprobado. La numeración proviene del manifiesto y no se recalcula;
        las chapitas conservan sus códigos, enlaces, estados y reglas de activación.
      </p>
      <Link href="/superadmin/produccion/lotes/nuevo" className="mt-3 inline-flex rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-500">+ Nuevo lote comercial</Link>
    </header>
    <RegistrarLote />
    <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">Lotes ({batches.length})</h2>
      {!batches.length ? <p className="mt-3 text-sm text-slate-500">Todavía no hay lotes registrados.</p> :
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr>
              <th className="py-2 pr-3">Referencia</th><th className="py-2 pr-3">Identificación</th><th className="py-2 pr-3">Unidades</th>
              <th className="py-2 pr-3">Sin SKU</th><th className="py-2 pr-3">Estado de fabricación</th><th className="py-2 pr-3">Huella aprobada</th><th className="py-2">Registrado</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{batches.map(b => <tr key={b.id}>
              <td className="py-2 pr-3 font-mono text-xs"><Link className="font-bold text-blue-700 hover:underline dark:text-blue-400" href={`/superadmin/produccion/lotes/${b.id}`}>{b.ref}</Link></td>
              <td className="py-2 pr-3">{b.label}</td>
              <td className="py-2 pr-3">{b.registered} / {b.unitCount}</td>
              <td className="py-2 pr-3">{b.withoutSku}</td>
              <td className="py-2 pr-3">{retired.has(b.id) ? <b className="text-red-700 dark:text-red-400">Retirado</b> : BATCH_STATUS[b.status] ?? b.status}</td>
              <td className="py-2 pr-3 font-mono text-xs" title={b.sha256}>{b.sha256.slice(0, 16)}…</td>
              <td className="py-2 text-xs text-slate-500">{chileDateTime(b.importedAt)}</td>
            </tr>)}</tbody>
          </table>
        </div>}
    </section>
  </div>;
}
