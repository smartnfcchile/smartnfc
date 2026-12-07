import type { Metadata } from "next";
import Link from "next/link";
import BackToExperience, { DemoNote } from "../../../../components/experience/BackToExperience";
import { SAKURA_BRAND, SAKURA_MENU, clp } from "../../../../content/experience/sakura";
import { keychainId, withKeychain, type SearchParams } from "../../../../lib/experience/navigation";

// Carta digital de demostración (el motor Local enlaza el menú a una URL externa; aquí se muestra una carta ficticia).
// Solo lectura: no hay pedidos ni pagos.
export const metadata: Metadata = { title: "Carta · Sakura Sushi Bar · SmartNFC Experience", robots: { index: false, follow: false } };

export default async function SakuraCarta({ searchParams }: { searchParams: SearchParams }) {
  const k = keychainId((await searchParams).k);
  const c = SAKURA_BRAND.primaryColor;
  return (
    <div className="min-h-screen bg-[#faf7f5] pb-6 text-slate-900">
      <BackToExperience k={k} />
      <header className="px-5 pb-4 pt-20" style={{ background: `linear-gradient(180deg, ${c}22, transparent)` }}>
        <Link href={withKeychain("/experiencia/sakura", k)} className="text-sm font-semibold" style={{ color: c }}>← Volver a Sakura Sushi Bar</Link>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight">Nuestra carta</h1>
        <p className="mt-1 text-sm text-slate-600">{SAKURA_BRAND.shortDescription}</p>
      </header>
      <nav aria-label="Categorías" className="sticky top-0 z-40 flex gap-2 overflow-x-auto bg-[#faf7f5]/95 px-5 py-3 backdrop-blur">
        {SAKURA_MENU.map(cat => (
          <a key={cat.id} href={`#${cat.id}`} className="shrink-0 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold shadow-sm">{cat.name}</a>
        ))}
      </nav>
      <main className="mx-auto max-w-xl space-y-8 px-5 pt-2">
        {SAKURA_MENU.map(cat => (
          <section key={cat.id} id={cat.id} aria-labelledby={`h-${cat.id}`} className="scroll-mt-16">
            <h2 id={`h-${cat.id}`} className="mb-3 text-xl font-extrabold">{cat.name}</h2>
            <ul className="space-y-3">
              {cat.items.map(it => (
                <li key={it.name} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-bold leading-snug">{it.name}</h3>
                    <span className="shrink-0 font-extrabold" style={{ color: c }}>{clp(it.price)}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-600">{it.desc}</p>
                  {it.tags && <p className="mt-2 flex gap-1.5">{it.tags.map(t => <span key={t} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-700">{t}</span>)}</p>}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </main>
      <DemoNote>Carta y precios ficticios de demostración. No se realizan pedidos ni pagos.</DemoNote>
    </div>
  );
}
