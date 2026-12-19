import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperAdmin } from "../../../../lib/permissions";
import FabricacionClient from "./FabricacionClient";

export const metadata: Metadata = { title: "Manifiesto de lote", robots: { index: false, follow: false } };

// SmartNFC Core · P2a. Todo el procesamiento ocurre en el navegador: esta página no lee ni escribe la base de datos,
// no recibe archivos en el servidor y no almacena nada. Solo SUPERADMIN (el layout y esta página lo verifican).
export default async function FabricacionPage() {
  await requireSuperAdmin();
  return <div className="space-y-6">
    <header>
      <Link href="/superadmin/produccion" className="text-xs font-bold text-blue-700 hover:underline dark:text-blue-400">← Producción</Link>
      <p className="mt-3 text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">SmartNFC Pet · Fabricación</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Manifiesto de un lote histórico</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">
        Carga el CSV público de un lote comercial creado fuera del asistente y fija su manifiesto para registrarlo. Las planchas para el proveedor se descargan solo desde una orden emitida.
        Los archivos se procesan solo en este navegador: no se envían al servidor ni se guardan.
      </p>
    </header>
    <FabricacionClient />
  </div>;
}
