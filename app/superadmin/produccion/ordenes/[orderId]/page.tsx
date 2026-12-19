import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "../../../../../lib/permissions";
import { getOrder } from "../../../../../lib/production/orders";
import OrdenDetalle from "./OrdenDetalle";

export const metadata: Metadata = { title: "Orden emitida", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// SmartNFC Core · E1.7 — una orden guardada: instantánea histórica, archivos públicos, cancelación y auditoría.
export default async function OrdenEmitidaPage({ params }: { params: Promise<{ orderId: string }> }) {
  await requireSuperAdmin();
  const { orderId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(orderId)) notFound();
  const data = await getOrder(orderId);
  if (!data) notFound();
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion/ordenes" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Órdenes de fabricación</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">Orden de fabricación</p>
      <h1 className="mt-1 break-all font-mono text-2xl font-black text-slate-950 dark:text-white">{data.orderRef}</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Lote <Link href={`/superadmin/produccion/lotes/${data.batchId}`} className="font-mono font-bold text-blue-700 hover:underline dark:text-blue-400">{data.batchRef}</Link></p>
    </header>
    <OrdenDetalle data={data} />
  </div>;
}
