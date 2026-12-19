import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../lib/permissions";
import { prisma } from "../../../../lib/prisma";
import { retiredBatchIds } from "../../../../lib/production/batch-retired";
import { BATCH_STATUS, card } from "../ui";

export const metadata: Metadata = { title: "Estación de programación NFC", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// SmartNFC Core · P3b — selección del lote para la estación de programación y control de calidad.
export default async function EstacionIndexPage() {
  await requireSuperAdmin();
  const batches = await prisma.productionBatch.findMany({ orderBy: { importedAt: "desc" }, take: 50,
    select: { id: true, ref: true, label: true, status: true, unitCount: true, petTagBatch: { select: { kind: true } } } });
  const retired = await retiredBatchIds(batches.map(b => b.id));
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Producción</Link>
      <h1 className="mt-3 text-2xl font-black text-slate-950 dark:text-white">Estación de programación NFC</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Selecciona un lote. La estación se habilita después de registrar su recepción física completa.</p>
    </header>
    <ul className="space-y-3">
      {batches.length === 0 && <li className={card}>No hay lotes de fabricación registrados.</li>}
      {batches.map(b => <li key={b.id}>
        {/* Enlace con carga completa: la estación recibe su propia Permissions-Policy (cámara) solo en un documento nuevo. */}
        <a href={`/superadmin/produccion/estacion/${b.id}`} className={`${card} block hover:border-blue-400`}>
          <div className="font-mono text-lg font-black">{b.ref}</div>
          <div className="text-sm text-slate-600 dark:text-slate-400">{b.label} · {b.unitCount} unidades · {retired.has(b.id) ? <b className="text-red-700 dark:text-red-400">RETIRADO</b> : BATCH_STATUS[b.status] ?? b.status}</div>
        </a>
      </li>)}
    </ul>
  </div>;
}
