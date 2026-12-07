// Navegación de SmartNFC Experience. Punto único para:
// - conservar el identificador del llavero (`k`) entre la landing y las cuatro experiencias (preparado para E3);
// - construir enlaces que E3 podrá instrumentar para registrar accesos por experiencia.
// Las demos NO registran métricas en los motores originales (Local, Pet, UV).
export const EXPERIENCE_HOME = "/experiencia";
export const KEYCHAIN_PARAM = "k";
const KEYCHAIN_ID = /^[A-Za-z0-9_-]{1,64}$/;

export type ExperienceId = "perfil" | "local" | "uv" | "pet";

/** Normaliza el identificador del llavero recibido en la URL. Devuelve null si falta o no es válido. */
export function keychainId(raw: string | string[] | undefined | null): string | null {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return v && KEYCHAIN_ID.test(v) ? v : null;
}

/** Agrega `k` a una ruta interna, si existe. */
export function withKeychain(path: string, k: string | null): string {
  if (!k) return path;
  return `${path}${path.includes("?") ? "&" : "?"}${KEYCHAIN_PARAM}=${encodeURIComponent(k)}`;
}

export type SearchParams = Promise<Record<string, string | string[] | undefined>>;
