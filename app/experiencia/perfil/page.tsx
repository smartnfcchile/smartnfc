import type { Metadata } from "next";
import BackToExperience, { DemoNote } from "../../../components/experience/BackToExperience";
import PublicCardPage from "../../c/[slug]/page";
import { keychainId, type SearchParams } from "../../../lib/experience/navigation";

// Perfil profesional REAL de Ariel Jara, mostrado con la misma página pública /c/[slug] (sin modificarla),
// más el botón de retorno a SmartNFC Experience. /c/ariel-jara sigue igual para todos los demás accesos.
export const metadata: Metadata = { title: "Ariel Jara · SmartNFC Experience", robots: { index: false, follow: false } };

const SLUG = "ariel-jara";

export default async function PerfilExperience({ searchParams }: { searchParams: SearchParams }) {
  const k = keychainId((await searchParams).k);
  // Laboratorio sin base de datos: el perfil real solo existe en producción.
  if (!process.env.DATABASE_URL) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#07101F] px-6 text-center text-white">
        <BackToExperience k={k} />
        <div className="max-w-sm space-y-3">
          <h1 className="text-2xl font-extrabold">Perfil real de Ariel Jara</h1>
          <p className="text-slate-300">Este entorno de laboratorio no tiene base de datos. El perfil se muestra con sus datos reales en producción.</p>
          <a className="inline-flex min-h-11 items-center rounded-xl bg-[#2563EB] px-5 font-bold" href={`https://www.smartnfc.cl/c/${SLUG}`}>Abrir perfil en smartnfc.cl</a>
          <DemoNote>Aviso visible solo cuando falta la base de datos.</DemoNote>
        </div>
      </main>
    );
  }
  return (
    <>
      <BackToExperience k={k} />
      <PublicCardPage params={Promise.resolve({ slug: SLUG })} searchParams={Promise.resolve({})} />
    </>
  );
}
