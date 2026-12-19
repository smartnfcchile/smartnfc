import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../../lib/permissions";
import { getBatchCreationOptions, listRecentCreations } from "../../../../../lib/production/new-batch";
import { isDemoEnvironment } from "../../../../../lib/production/identity";
import { retiredBatchIds } from "../../../../../lib/production/batch-retired";
import NuevoLoteClient from "./NuevoLoteClient";

export const metadata: Metadata = { title: "Nuevo lote comercial", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function NuevoLotePage() {
  await requireSuperAdmin();
  const [options, recent] = await Promise.all([getBatchCreationOptions(), listRecentCreations(10)]);
  const retired = await retiredBatchIds(recent.map(r => r.batchId));
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion/lotes" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Lotes registrados</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Fabricación</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Nuevo lote comercial</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
        Elige la familia de productos, los modelos (SKU) y sus cantidades. SmartNFC crea las identidades, las numera desde 0001
        dentro del lote, registra el lote y te entrega una sola vez el archivo privado de códigos de activación.
      </p>
    </header>
    <NuevoLoteClient options={options} demo={isDemoEnvironment()} recent={recent.filter(r => !retired.has(r.batchId))} />
  </div>;
}
