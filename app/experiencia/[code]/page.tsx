import type { Metadata } from "next";
import { redirect } from "next/navigation";
import ExperienceLanding from "../../../components/experience/ExperienceLanding";
import { EXPERIENCE_SHARE } from "../../../content/experience";
import { EXPERIENCE_HOME, INITIAL_KEYCHAIN_CODES, keychainId } from "../../../lib/experience/navigation";

// Landing individual de cada llavero (/experiencia/001…). Es la MISMA landing general: no consulta la base ni muestra
// datos del llavero. El estado operativo se valida en el servidor al registrar eventos (E3.3), sin redespliegue.
// Las rutas estáticas perfil, sakura, uv e hipolito tienen prioridad sobre este segmento.
export const dynamicParams = true; // lotes futuros (061…9999) se generan bajo demanda

export function generateStaticParams() {
  return INITIAL_KEYCHAIN_CODES.map(code => ({ code }));
}

export const metadata: Metadata = {
  title: "SmartNFC Experience",
  description: EXPERIENCE_SHARE.text,
  alternates: { canonical: EXPERIENCE_HOME }, // siempre la URL general
  robots: { index: false, follow: false },
};

export default async function KeychainLanding({ params }: { params: Promise<{ code: string }> }) {
  const k = keychainId((await params).code);
  // Identificador con formato inválido: landing general, sin atribución.
  if (!k) redirect(EXPERIENCE_HOME);
  return <ExperienceLanding k={k} />;
}
