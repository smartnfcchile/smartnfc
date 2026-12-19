import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "../../../../../lib/permissions";
import { getStationOverview, simulationAllowed as simAllowed } from "../../../../../lib/production/station";
import RetiredNotice from "../../lotes/RetiredNotice";
import EstacionClient from "./EstacionClient";

export const metadata: Metadata = { title: "Estación de programación NFC", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function EstacionPage({ params }: { params: Promise<{ batchId: string }> }) {
  await requireSuperAdmin();
  const { batchId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(batchId)) notFound();
  const overview = await getStationOverview(batchId);
  if (!overview) notFound();
  // La simulación no existe en producción: allí ni siquiera se ofrece.
  const simulationAllowed = simAllowed();
  return <div className="space-y-4">
    <header>
      <Link href="/superadmin/produccion/estacion" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Lotes</Link>
      <p className="mt-2 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">Estación de programación y control de calidad</p>
      <h1 className="mt-1 font-mono text-xl font-black text-slate-950 dark:text-white">{overview.batch.ref}</h1>
      {/* Carga completa (<a>): la conciliación también necesita su cabecera de cámara. */}
      <a href={`/superadmin/produccion/estacion/${batchId}/conciliacion`} className="mt-2 inline-block text-sm font-bold text-violet-700 hover:underline dark:text-violet-400">Ir a conciliación (chapita + chip + tarjeta) →</a>
    </header>
    <RetiredNotice batchId={batchId} />
    <EstacionClient initial={overview} simulationAllowed={simulationAllowed} />
  </div>;
}
