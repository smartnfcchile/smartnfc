import { verifyPreviewConfig } from "./preview-config.mjs";

// Guarda de rutas del Preview de laboratorio SmartNFC Pet (etapa 9.4 A.1). Es una capa previa: no reemplaza la
// autorización de cada página, acción de servidor y API.
// - "off": fuera de Vercel, o en Vercel sin señales del laboratorio Pet → SmartNFC normal, sin cambios.
// - "lab": Vercel Preview con la configuración Pet validada → solo la lista explícita de rutas Pet; el resto, 404.
// - "deny": señales del laboratorio con configuración incompleta o contradictoria → 404 a todo (falla cerrada).
type Env = Record<string, string | undefined>;
export type PetLabGuardMode = "off" | "lab" | "deny";
export type PetLabRoute = { kind: "allow" | "deny" | "robots" | "dashboard" } | { kind: "redirect"; to: string };

export const PET_LAB_NOINDEX = "noindex, nofollow, noarchive";
export const PET_LAB_ROBOTS = "User-agent: *\nDisallow: /\n";

// Cualquiera de estas variables indica que el despliegue pretende ser el laboratorio Pet.
const LAB_SIGNALS = ["PET_LAB_TAG_ORIGIN", "PET_LAB_SIGNUP", "PET_DB_MARKER", "PET_DB_EXPECTED_HOST", "PET_DB_EXPECTED_NAME"];

export function petLabGuardMode(env: Env = process.env): PetLabGuardMode {
  const onVercel = env.VERCEL === "1" || !!env.VERCEL_ENV;
  const requested = env.PET_ENABLED === "1" || env.EMAIL_DELIVERY === "preview-outbox" || env.PET_PHOTO_STORE === "db" ||
    LAB_SIGNALS.some(k => !!env[k]);
  if (!onVercel || !requested) return "off";
  if (env.DIRECT_URL) return "deny"; // la conexión del propietario nunca se carga en Vercel
  return verifyPreviewConfig(env, { mode: "runtime" }).ok ? "lab" : "deny";
}

// Recursos estáticos indispensables para Pet: fotos de la semilla, ícono de marca y favicon.
const PET_STATIC = [/^\/images\/pet\/[a-z0-9-]+\.webp$/, /^\/brand\/smartnfc-(icon|logo-nav)\.png$/, /^\/icon\.png$/];
const PET_ROUTES = [
  /^\/pet\/[A-Za-z0-9]{12,27}$/, // ficha pública (URL de la chapita)
  /^\/activar-chapita(\/(confirmar|condiciones|privacidad))?$/, // registro, confirmación y activación
  /^\/dashboard\/(mascotas|configuracion)$/, // panel del tutor y su Configuración (tema; el menú lateral compartido la muestra a todos)
  /^\/superadmin\/mascotas(\/buzon)?$/, // Superadmin Pet y buzón simulado
  /^\/(login|olvide-mi-contrasena|restablecer-contrasena)$/, // acceso y recuperación de contraseña
  /^\/api\/auth\/(csrf|session|providers|signin(\/credentials)?|callback\/credentials|signout|error|_log)$/, // NextAuth con credenciales
  /^\/api\/panel-session$/,
  /^\/api\/pet\/(photo|scan)$/,
  /^\/api\/pet\/photo\/[a-f0-9]{32}\.webp$/,
  ...PET_STATIC,
];
// Entradas compartidas que en el laboratorio solo redirigen: nunca muestran contenido comercial.
const PET_REDIRECTS = new Map([["/", "/login"], ["/superadmin", "/superadmin/mascotas"]]);

export function petLabRoute(pathname: string, search: URLSearchParams): PetLabRoute {
  const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
  if (path === "/robots.txt") return { kind: "robots" };
  if (path === "/dashboard") return { kind: "dashboard" }; // destino según el rol de la sesión
  const to = PET_REDIRECTS.get(path);
  if (to) return { kind: "redirect", to };
  if (path === "/_next/image") return { kind: petLabImage(search.get("url")) ? "allow" : "deny" };
  return { kind: PET_ROUTES.some(re => re.test(path)) ? "allow" : "deny" };
}

export const petLabDashboardTarget = (role: unknown) => role === "SUPERADMIN" ? "/superadmin/mascotas" : "/dashboard/mascotas";

// El optimizador de imágenes solo sirve recursos estáticos Pet locales (las fotos subidas no lo usan).
function petLabImage(url: string | null) {
  if (!url?.startsWith("/") || url.startsWith("//")) return false;
  try { return PET_STATIC.some(re => re.test(new URL(url, "http://pet-lab.invalid").pathname)); } catch { return false; }
}
