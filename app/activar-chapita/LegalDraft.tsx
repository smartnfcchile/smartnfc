import { PET_PRIVACY_VERSION, PET_TERMS_VERSION } from "../../lib/pet/signup";

// Textos legales PROVISIONALES de laboratorio. No son válidos para comercialización: deben reemplazarse por los
// textos aprobados (con nueva versión) antes de habilitar el registro comercial.
const DOCS = {
  terms: { title: "Condiciones de uso · SmartNFC Pet", version: PET_TERMS_VERSION, items: [
    "Texto provisional de laboratorio, sin validez comercial ni legal.",
    "La chapita habilita una ficha pública de la mascota mientras su tutor la mantenga activa.",
    "El tutor es responsable de la información que publica y puede ocultarla o editarla en cualquier momento.",
    "Los códigos privados de activación son de un solo uso y no deben compartirse.",
  ] },
  privacy: { title: "Política de privacidad · SmartNFC Pet", version: PET_PRIVACY_VERSION, items: [
    "Texto provisional de laboratorio, sin validez comercial ni legal.",
    "Se guardan el nombre y correo del tutor, los datos de la mascota y la aceptación de estas condiciones con su versión.",
    "Las lecturas detalladas de la chapita se conservan 90 días; después solo quedan totales diarios sin datos personales.",
    "No se publican datos de contacto sin el consentimiento del tutor.",
  ] },
} as const;

export default function LegalDraft({ doc }: { doc: keyof typeof DOCS }) {
  const d = DOCS[doc];
  return <main className="min-h-screen bg-[#f6f3ee] px-4 pb-12 pt-6 text-[#1c1917]">
    <article className="mx-auto max-w-md rounded-3xl bg-white p-6 shadow-sm">
      <p className="w-fit rounded-full bg-red-100 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[.12em] text-red-800">Provisional · laboratorio</p>
      <h1 className="mt-3 text-2xl font-extrabold">{d.title}</h1>
      <p className="mt-1 text-xs text-stone-500">Versión {d.version}</p>
      <ul className="mt-4 list-disc space-y-2 pl-5 text-stone-700">{d.items.map(i => <li key={i}>{i}</li>)}</ul>
    </article>
  </main>;
}
