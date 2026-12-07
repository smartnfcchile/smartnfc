import type { Metadata } from "next";
import LocalLandingView from "../../../components/local/public/LocalLandingView";
import BackToExperience, { DemoNote } from "../../../components/experience/BackToExperience";
import { SAKURA_BRAND, SAKURA_PROMOTION } from "../../../content/experience/sakura";
import { keychainId, withKeychain, type SearchParams } from "../../../lib/experience/navigation";
import type { PublicAction } from "../../../lib/local/public-actions";

// Demo de SmartNFC Local con el motor real de la landing pública (LocalLandingView) y datos ficticios.
// No lee ni escribe la base de datos y no registra visitas ni clics en el motor Local.
export const metadata: Metadata = { title: "Sakura Sushi Bar · SmartNFC Experience", robots: { index: false, follow: false } };

const SIMULATED: Record<string, string> = {
  resena: "Aquí se abriría la página de reseñas en Google del local.",
  whatsapp: "Aquí se abriría WhatsApp para reservar una mesa.",
  instagram: "Aquí se abriría el Instagram del local.",
  ubicacion: "Aquí se abriría el mapa para llegar al local.",
};

export default async function SakuraDemo({ searchParams }: { searchParams: SearchParams }) {
  const sp = await searchParams;
  const k = keychainId(sp.k);
  const accion = typeof sp.accion === "string" && sp.accion in SIMULATED ? sp.accion : null;
  const here = (a: string) => withKeychain(`/experiencia/sakura?accion=${a}`, k);
  const actions: PublicAction[] = [
    { key: "menu", type: "MENU", label: "Ver la carta", detail: "Entradas, rolls, tablas y bebidas", href: withKeychain("/experiencia/sakura/carta", k), order: 0, enabled: true, external: false, group: "primary" },
    { key: "review", type: "GOOGLE_REVIEW", label: "Déjanos tu reseña en Google", href: here("resena"), order: 1, enabled: true, external: false, group: "secondary" },
    { key: "wa", type: "WHATSAPP", label: "Reservar por WhatsApp", href: here("whatsapp"), order: 2, enabled: true, external: false, group: "secondary" },
    { key: "ig", type: "INSTAGRAM", label: "Síguenos en Instagram", href: here("instagram"), order: 3, enabled: true, external: false, group: "secondary" },
    { key: "loc", type: "LOCATION", label: "Cómo llegar", detail: SAKURA_BRAND.address, href: here("ubicacion"), order: 4, enabled: true, external: false, group: "contact" },
  ];
  return (
    <>
      <BackToExperience k={k} />
      {accion && (
        <div role="status" className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-xl">
          <b>Demostración:</b> {SIMULATED[accion]} No se envió ningún mensaje ni reseña.
        </div>
      )}
      <LocalLandingView brand={SAKURA_BRAND} actions={actions} promotion={SAKURA_PROMOTION} />
      <DemoNote>Sakura Sushi Bar es un local ficticio creado para mostrar SmartNFC Local. Las acciones son simuladas.</DemoNote>
    </>
  );
}
