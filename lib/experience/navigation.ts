// Navegación de SmartNFC Experience. Punto único para:
// - el identificador público del llavero (`001`…): formato, URL individual y conservación durante el recorrido;
// - construir enlaces que E3.3 instrumentará para registrar accesos por experiencia.
// Aquí solo se valida el FORMATO. El estado operativo (activo/inactivo/perdido) se valida en el servidor al registrar
// eventos (E3.3), para que desactivar un llavero surta efecto sin redespliegue. Nunca se exponen datos del llavero.
export const EXPERIENCE_HOME = "/experiencia";
export const KEYCHAIN_PARAM = "k";
/** Códigos permanentes: 001…999 (3 dígitos) y 1000…9999. Nunca coinciden con perfil, sakura, uv ni hipolito. */
// 001…999 (3 dígitos) y 1000…9999 (4 dígitos, sin cero inicial). Excluye 000 y formas ambiguas como 0999.
const KEYCHAIN_CODE = /^(?:00[1-9]|0[1-9]\d|[1-9]\d{2}|[1-9]\d{3})$/;

/** Lote inicial Experience 60: 001…060 (se pregeneran). Lotes posteriores se generan bajo demanda. */
export const INITIAL_KEYCHAIN_CODES: readonly string[] = Array.from({ length: 60 }, (_, i) => String(i + 1).padStart(3, "0"));

export type ExperienceId = "perfil" | "local" | "uv" | "pet";

/** Normaliza el identificador recibido (segmento o `?k=`). Devuelve null si falta o no tiene formato válido. */
export function keychainId(raw: string | string[] | undefined | null): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && KEYCHAIN_CODE.test(v) ? v : null;
}

/** Landing del llavero (`/experiencia/001`) o general (`/experiencia`). */
export function experienceHome(k: string | null): string {
  return k ? `${EXPERIENCE_HOME}/${k}` : EXPERIENCE_HOME;
}

/** Agrega `k` a una ruta de experiencia, si existe. */
export function withKeychain(path: string, k: string | null): string {
  if (!k) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${KEYCHAIN_PARAM}=${encodeURIComponent(k)}`;
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
