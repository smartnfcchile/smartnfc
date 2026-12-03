// Imágenes de la landing Soluciones NFC y de las tarjetas de la portada. Son escenas ILUSTRATIVAS: no representan
// instalaciones de clientes ni evidencian funcionalidades. Las OG (JPG) llevan un logo recreado: no usarlas hasta reemplazarlo.
export type Asset = { file: string; width: number; height: number; alt: string; ready: boolean; note: string };
const d = "/images/soluciones-nfc/";
export const SOLUCIONES_ASSETS = {
  hero: { file: `${d}soluciones-hero.webp`, width: 1600, height: 900, alt: "Trabajador de acuicultura escanea con su celular un punto NFC instalado en un poste", ready: true, note: "Hero" },
  uv: { file: `${d}soluciones-uv.webp`, width: 1600, height: 900, alt: "Equipo de trabajo en una balsa jaula de acuicultura, escena ilustrativa de prevención UV", ready: true, note: "Radiación UV" },
  extintores: { file: `${d}soluciones-extintores.webp`, width: 1600, height: 900, alt: "Extintor con una etiqueta NFC, escena ilustrativa", ready: true, note: "Extintores" },
  turismo: { file: `${d}soluciones-turismo.webp`, width: 1600, height: 900, alt: "Visitantes frente a un panel turístico con código QR, escena ilustrativa", ready: true, note: "Turismo inteligente" },
  seguridad: { file: `${d}soluciones-seguridad.webp`, width: 1600, height: 900, alt: "Poste de seguridad ciudadana con punto NFC en un parque, escena ilustrativa", ready: true, note: "Seguridad ciudadana" },
  cierre: { file: `${d}soluciones-cierre.webp`, width: 1600, height: 900, alt: "Costanera y ciudad del sur de Chile junto a un lago", ready: true, note: "Cierre" },
} as const satisfies Record<string, Asset>;
export const HOME_ASSETS = {
  hero: SOLUCIONES_ASSETS.hero,
  mascotas: { file: "/images/home/home-mascotas.webp", width: 1600, height: 900, alt: "Perro con su chapita SmartNFC, escena ilustrativa", ready: true, note: "Portada · Mascotas" },
  soluciones: { file: "/images/home/home-soluciones.webp", width: 1600, height: 900, alt: "Planta industrial con punto NFC, escena ilustrativa", ready: true, note: "Portada · Soluciones NFC" },
  personas: { file: "/images/personas/persona-tarjeta.webp", width: 1600, height: 1200, alt: "Tarjeta NFC SmartNFC Personas", ready: true, note: "Portada · Personas" },
  locales: { file: "/images/locales/escena-sakura-meson.webp", width: 1600, height: 900, alt: "Soporte SmartNFC sobre el mesón de un local, escena ilustrativa", ready: true, note: "Portada · Locales" },
  empresas: { file: "/images/empresas/empresa-tarjetas-equipo.webp", width: 1200, height: 900, alt: "Tarjetas NFC de un equipo de trabajo, escena ilustrativa", ready: true, note: "Portada · Empresas" },
} as const satisfies Record<string, Asset>;
