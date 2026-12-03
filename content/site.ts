// Navegación comercial compartida (Etapa 1). Una sola lista alimenta encabezado, menú móvil y pie.
// `live: false` = la ruta aún no existe en producción: se muestra como "Próximamente" sin enlace, para no
// generar 404. Al publicar cada landing (Mascotas, Soluciones NFC) basta con cambiar su `live` a true.
import { HOME_WHATSAPP } from "./home";
import { PRIVACY_PATH } from "./legal/privacy";

export type SiteLineId = "personas" | "mascotas" | "locales" | "empresas" | "soluciones";
export type SiteLine = { id: SiteLineId; label: string; short: string; href: string; live: boolean };

// Mascotas y Soluciones NFC existen, pero en producción siguen ocultas hasta definir su flag (como la propia página).
const prod = process.env.VERCEL_ENV === "production";
const mascotasLive = !prod || process.env.MASCOTAS_LANDING_ENABLED === "1";
const solucionesLive = !prod || process.env.SOLUCIONES_LANDING_ENABLED === "1";

export const SITE_LINES: readonly SiteLine[] = [
  { id: "personas", label: "Personas", short: "Tarjetas NFC profesionales", href: "/personas", live: true },
  { id: "mascotas", label: "Mascotas", short: "Chapitas inteligentes NFC", href: "/mascotas", live: mascotasLive },
  { id: "locales", label: "Locales", short: "Puntos NFC y QR para negocios", href: "/local", live: true },
  { id: "empresas", label: "Empresas", short: "Perfiles de todo el equipo", href: "/empresas", live: true },
  { id: "soluciones", label: "Soluciones NFC", short: "Industria, turismo y ciudad", href: "/soluciones-nfc", live: solucionesLive },
];

/** Accesos existentes que la navegación nueva debe preservar. */
export const SITE_ACCESS = {
  login: { label: "Ingresar", href: "/login" },
  activatePet: { label: "Activar chapita", href: "/activar-chapita" },
  blog: { label: "Blog", href: "/blog" },
  privacy: { label: "Aviso de privacidad", href: PRIVACY_PATH },
  whatsapp: { label: "Hablar por WhatsApp", href: HOME_WHATSAPP },
} as const;
