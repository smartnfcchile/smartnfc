import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../lib/permissions";
import { SUPPORTED_LINES, listSkus } from "../../../../lib/production/catalog";
import CatalogoClient from "./CatalogoClient";

export const metadata: Metadata = { title: "Catálogo de productos físicos", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function CatalogoPage() {
  await requireSuperAdmin();
  const skus = await listSkus();
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Producción</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Catálogo maestro</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Catálogo de productos físicos</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
        Modelos físicos fabricados (SKU). El código es permanente y los SKU no se eliminan: se deshabilitan y conservan su historial.
        Sin precios: las ofertas comerciales se administran en el catálogo comercial. Las especificaciones «referenciales» aún no están validadas físicamente.
      </p>
    </header>
    <CatalogoClient skus={skus} lines={[...SUPPORTED_LINES]} />
  </div>;
}
