// Portada renovada: cinco líneas comerciales. Textos solo con funciones verificadas (sin CRM ni captura de datos, sin
// pagos). Sin checkout real, la compra es asistida (consulta por WhatsApp); no se muestran precios en la portada.
import { SALES_WHATSAPP_DIGITS } from "./locales/contact";
import type { SiteLineId } from "./site";

export type HomeLine = { id: SiteLineId; title: string; tagline: string; bullets: readonly string[]; cta: string; href: string; asset: "personas" | "mascotas" | "locales" | "empresas" | "soluciones"; illustrative?: boolean };

export const HOME_LINES: readonly HomeLine[] = [
  { id: "personas", title: "Personas", tagline: "Tu identidad profesional digital.", asset: "personas",
    bullets: ["Perfil profesional digital", "Guarda tu contacto en un toque", "Tarjeta física NFC y QR"], cta: "Ver Personas", href: "/personas" },
  { id: "mascotas", title: "Mascotas", tagline: "Su camino de vuelta a casa.", asset: "mascotas", illustrative: true,
    bullets: ["Ficha de la mascota", "Modo extravío", "Contacto directo con el tutor"], cta: "Ver Mascotas", href: "/mascotas" },
  { id: "locales", title: "Locales", tagline: "Conecta tu negocio.", asset: "locales", illustrative: true,
    bullets: ["Puntos NFC y QR en tu local", "WhatsApp, redes y reseñas", "Promociones y novedades"], cta: "Ver planes", href: "/local" },
  { id: "empresas", title: "Empresas", tagline: "Todo tu equipo, conectado.", asset: "empresas", illustrative: true,
    bullets: ["Perfiles de todo el equipo", "Administración desde un panel", "Paquetes según tamaño"], cta: "Solicitar propuesta", href: "/empresas" },
  { id: "soluciones", title: "Soluciones NFC", tagline: "Tecnología aplicada a terreno.", asset: "soluciones", illustrative: true,
    bullets: ["Prevención UV y extintores", "Turismo inteligente", "Seguridad ciudadana"], cta: "Ver soluciones", href: "/soluciones-nfc" },
];

/** Cómo funciona, para las cinco líneas. */
export const HOME_HOW = [
  { t: "Elige tu línea", d: "Personas, Mascotas, Locales, Empresas o Soluciones NFC: cada una con su propio recorrido." },
  { t: "Lo configuramos contigo", d: "Tu perfil, la ficha de tu mascota, los puntos de tu local, tu equipo o tu proyecto en terreno." },
  { t: "Conecta con un toque", d: "Al acercar el celular a la tarjeta, chapita o punto NFC, o escanear su QR, se abre la información. Sin aplicaciones." },
] as const;

export const HOME_WHY = [
  { t: "Simple y rápido", d: "Funciona con celulares con NFC o escaneando el QR." },
  { t: "Flexible", d: "Se adapta a tus procesos y necesidades." },
  { t: "Escalable", d: "Crece junto a tu equipo u organización." },
  { t: "Soporte en Chile", d: "Acompañamiento cercano desde Valdivia." },
] as const;

const wa = (msg: string) => `https://wa.me/${SALES_WHATSAPP_DIGITS}?text=${encodeURIComponent(msg)}`;
export const HOME_DEMO_WA = wa("Hola, quiero solicitar una demostración de SmartNFC.");

/** Productos destacados. Compra asistida mientras no exista checkout real (sin precios inventados). */
export const HOME_PRODUCTS = [
  { id: "card", title: "Tarjeta profesional NFC", tagline: "Tu contacto y tus redes en un toque.",
    image: { file: "/images/personas/persona-tarjeta.webp", width: 1600, height: 1200, alt: "Tarjeta NFC SmartNFC" },
    benefits: ["Perfil digital editable cuando quieras", "Guarda tu contacto en el celular de quien la toca", "NFC y QR en la misma tarjeta"],
    primary: { label: "Conocer la tarjeta", href: "/personas" },
    secondary: { label: "Adquirir con asesoría", href: wa("Hola, quiero adquirir una tarjeta profesional NFC SmartNFC.") } },
  { id: "tag", title: "Chapita inteligente para mascotas", tagline: "Su camino de vuelta a casa.",
    image: { file: "/images/mascotas/mascotas-chapita.webp", width: 1200, height: 900, alt: "Chapitas inteligentes SmartNFC Pet" },
    benefits: ["Ficha de tu mascota sin instalar aplicaciones", "Modo extravío en un toque", "Contacto directo con el tutor"],
    primary: { label: "Conocer la chapita", href: "/mascotas" },
    secondary: { label: "Adquirir con asesoría", href: wa("Hola, quiero adquirir la chapita inteligente SmartNFC Pet.") } },
] as const;
