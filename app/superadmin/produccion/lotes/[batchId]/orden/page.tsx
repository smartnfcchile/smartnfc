import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "../../../../../../lib/permissions";
import { getOrderSnapshot } from "../../../../../../lib/production/identity";
import { getOrder, getOrderGate } from "../../../../../../lib/production/orders";
import { manufacturingBlock, manufacturingBlockedMessage } from "../../../../../../lib/production/creation-guard";
import OrdenClient from "./OrdenClient";

export const metadata: Metadata = { title: "Orden de fabricación", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

// SmartNFC Core · P2b — orden de fabricación por SKU de un lote registrado. La instantánea es de solo lectura y no
// contiene códigos privados. La emisión se hace y se guarda en el servidor (E1.7); esta página solo la prepara.
export default async function OrdenPage({ params, searchParams }: { params: Promise<{ batchId: string }>; searchParams: Promise<{ sel?: string | string[]; reemplaza?: string | string[] }> }) {
  await requireSuperAdmin();
  const { batchId } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(batchId)) notFound();
  // E1.2: sin archivo privado verificado, un lote del asistente no emite orden (la instantánea ni siquiera se calcula).
  const blocked = await manufacturingBlock({ productionBatchId: batchId });
  if (blocked) return <div className="space-y-6">
    <header>
      <Link href={`/superadmin/produccion/lotes/${batchId}`} className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Detalle del lote</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Orden de fabricación por modelo</p>
      <h1 className="mt-1 font-mono text-2xl font-black text-slate-950 dark:text-white">{blocked.ref}</h1>
    </header>
    <div role="alert" className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950 dark:text-red-100">
      <p className="font-black">Orden bloqueada</p>
      <p className="mt-1">{manufacturingBlockedMessage(blocked.ref)}</p>
      <Link href="/superadmin/produccion/lotes/nuevo" className="mt-3 inline-flex rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-blue-500">Verificar el archivo privado</Link>
    </div>
  </div>;
  const snapshot = await getOrderSnapshot(batchId);
  if (!snapshot) notFound();
  const gate = await getOrderGate(batchId);
  const query = await searchParams, raw = query.sel;
  const prev = typeof query.reemplaza === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(query.reemplaza) ? await getOrder(query.reemplaza) : null;
  const replaces = prev?.status === "CANCELLED" && prev.batchId === batchId && prev.order
    ? { id: prev.id, orderRef: prev.orderRef, supplier: prev.supplier, print: prev.order.print, qrMmBySku: Object.fromEntries(prev.order.skus.map(s => [s.sku, String(s.qrMm)])) } : null;
  const sel = typeof raw === "string" && /^[0-9,-]{1,4000}$/.test(raw) ? raw.replace(/,/g, ", ") : "";
  return <div className="space-y-6">
    <header>
      <Link href={`/superadmin/produccion/lotes/${batchId}`} className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Detalle del lote</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Orden de fabricación por modelo</p>
      <h1 className="mt-1 font-mono text-2xl font-black text-slate-950 dark:text-white">{snapshot.batch.ref}</h1>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{snapshot.batch.label} · {snapshot.batch.unitCount} identidades registradas</p>
    </header>
    <OrdenClient initial={snapshot} initialGate={gate} initialSelection={sel} replaces={replaces} />
  </div>;
}
