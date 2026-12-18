import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "../../../../../../lib/permissions";
import { getReconcileOverview } from "../../../../../../lib/production/reconcile";
import { simulationAllowed as simAllowed } from "../../../../../../lib/production/station";
import RetiredNotice from "../../../lotes/RetiredNotice";
import ConciliacionClient from "./ConciliacionClient";

export const metadata: Metadata = { title: "Conciliación de chapita, chip y tarjeta", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// SmartNFC Core · P3c — estación de conciliación (solo Superadmin). Requiere la cámara: next.config.ts le aplica
// camera=(self), igual que a la estación de programación; se llega con carga completa del documento (<a>).
export default async function ConciliacionPage({ params }: { params: Promise<{ batchId: string }> }) {
  await requireSuperAdmin();
  const { batchId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(batchId)) notFound();
  const overview = await getReconcileOverview(batchId);
  if (!overview) notFound();
  return <div className="space-y-4">
    <header>
      <a href={`/superadmin/produccion/estacion/${batchId}`} className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Estación de programación</a>
      <p className="mt-2 text-xs font-bold uppercase tracking-[.22em] text-violet-700 dark:text-violet-400">Conciliación · chapita + chip + tarjeta</p>
      <h1 className="mt-1 font-mono text-xl font-black text-slate-950 dark:text-white">{overview.batch.ref}</h1>
    </header>
    <RetiredNotice batchId={batchId} />
    <ConciliacionClient initial={overview} simulationAllowed={simAllowed()} />
  </div>;
}
