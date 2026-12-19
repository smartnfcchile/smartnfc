import Link from "next/link";
import { prisma } from "../../../lib/prisma";
import { requireSuperAdmin } from "../../../lib/permissions";
import ProduccionClient from "./ProduccionClient";

export const dynamic = "force-dynamic";

export default async function ProduccionPage() {
  await requireSuperAdmin();
  const cards = await prisma.card.findMany({
    orderBy: [{ company: { name: "asc" } }, { updatedAt: "desc" }],
    select: {
      id: true, name: true, slug: true, profileName: true, isActive: true, updatedAt: true,
      company: { select: { id: true, name: true } },
      user: { select: { id: true, name: true, email: true } },
      physicalCardDesigns: {
        where: { status: { not: "ARCHIVED" } }, orderBy: { updatedAt: "desc" },
        select: { id: true, name: true, status: true, version: true, updatedAt: true, template: { select: { name: true } } },
      },
    },
  });

  return <div className="space-y-6">
    <header>
      <p className="text-xs font-bold uppercase tracking-[.22em] text-blue-700 dark:text-blue-400">Centro de archivos</p>
      <h1 className="mt-1 text-3xl font-black text-slate-950 dark:text-white">Producción de tarjetas</h1>
      <p className="mt-2 max-w-3xl text-sm text-slate-600 dark:text-slate-400">QR y artes de impresión de todas las tarjetas, organizados por empresa y usuario. Los SVG son editables y los PDF están listos para revisión de imprenta.</p>
      <nav aria-label="Fabricación e identidad de productos" className="mt-3 flex flex-wrap gap-2">
        <Link href="/superadmin/produccion/fabricacion" className="inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Manifiesto de lotes históricos →</Link>
        <Link href="/superadmin/produccion/lotes" className="inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Lotes registrados →</Link>
        <Link href="/superadmin/produccion/ordenes" className="inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Órdenes de fabricación →</Link>
        <Link href="/superadmin/produccion/catalogo" className="inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Catálogo de productos físicos →</Link>
        <Link href="/superadmin/produccion/estacion" className="inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Estación de programación NFC →</Link>
        <Link href="/superadmin/produccion/claves" className="inline-flex rounded-xl border border-blue-300 px-3 py-2 text-xs font-bold text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300 dark:hover:bg-blue-950">Claves de tarjetas de activación →</Link>
      </nav>
    </header>
    <ProduccionClient cards={cards.map(card => ({ ...card, updatedAt: card.updatedAt.toISOString(), physicalCardDesigns: card.physicalCardDesigns.map(design => ({ ...design, updatedAt: design.updatedAt.toISOString() })) }))} />
    <p className="text-xs text-slate-500">¿No aparece un arte? El usuario aún no ha creado un diseño físico para esa tarjeta. Puedes identificarlo aquí sin pedirle archivos por mensajería.</p>
  </div>;
}
