import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../lib/permissions";
import { labCardKeysAllowed, listCardKeys } from "../../../../lib/production/card-key-registry";
import ClavesClient from "./ClavesClient";

export const metadata: Metadata = { title: "Claves de tarjetas de activación", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function ClavesPage() {
  await requireSuperAdmin();
  const keys = await listCardKeys();
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Producción</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Core · Custodia de claves</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Claves de tarjetas de activación</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
        SmartNFC solo conoce la <b>huella pública</b> (keyId) de cada clave autorizada. La clave existe únicamente en sus dos respaldos
        cifrados, custodiados fuera de línea. Las tarjetas de producción se aceptan solo si su clave está autorizada aquí.
      </p>
    </header>
    <ClavesClient keys={keys} labAllowed={labCardKeysAllowed()} />
  </div>;
}
