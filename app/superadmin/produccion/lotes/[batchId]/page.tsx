import type { Metadata } from "next";
import PrivateFileWarning from "../PrivateFileWarning";
import RetiredNotice from "../RetiredNotice";
import RetirarLote from "./RetirarLote";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "../../../../../lib/permissions";
import { getProductionBatch, getSkuHistory } from "../../../../../lib/production/identity";
import LoteClient from "./LoteClient";

export const metadata: Metadata = { title: "Detalle de lote de fabricación", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function LotePage({ params }: { params: Promise<{ batchId: string }> }) {
  await requireSuperAdmin();
  const { batchId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(batchId)) notFound();
  const data = await getProductionBatch(batchId);
  if (!data) notFound();
  const history = await getSkuHistory(batchId);
  const retired = data.units.length > 0 && data.units.every(u => u.sourceStatus === "RETIRED");
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion/lotes" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Lotes registrados</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">Lote de fabricación · {data.batch.line}</p>
      <h1 className="mt-1 font-mono text-2xl font-black text-slate-950 dark:text-white">{data.batch.ref}</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{data.batch.label}</p>
      <a href={`/superadmin/produccion/estacion/${data.batch.id}`} className="mt-2 inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Estación de programación y control de calidad →</a>
      <Link href={`/superadmin/produccion/ordenes?lote=${data.batch.id}`} className="ml-2 mt-2 inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Órdenes de este lote →</Link>
    </header>
    {retired ? <RetiredNotice batchId={batchId} /> : <PrivateFileWarning batchId={batchId} />}
    <LoteClient data={data} history={history} />
    {!retired && <RetirarLote batchId={batchId} />}
  </div>;
}
