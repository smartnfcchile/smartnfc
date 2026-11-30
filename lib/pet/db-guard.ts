import type { PrismaClient } from "@prisma/client";
import { PET_MARKER_SQL, petMarkerFrom } from "./preview-config.mjs";

// Guarda de conexión propia de SmartNFC Pet para un Preview con base independiente. No reemplaza ni
// relaja las guardas generales: es una exigencia adicional. Falla cerrada ante cualquier duda.
// Requiere coincidencia exacta de host y base y un marcador de identidad configurado en la propia
// base que solo su dueño puede fijar y que una base ajena no tiene (ver PET_MARKER_SQL en preview-config.mjs).
export type PetDbExpectation = { host: string; database: string; marker: string };
type Env = Record<string, string | undefined>;
type Check = { ok: true } | { ok: false; reason: string };

const MARKER_RE = /^smartnfc-pet-[a-z0-9-]{8,64}$/;

export function expectedPetDb(env: Env = process.env): PetDbExpectation | null {
  const host = env.PET_DB_EXPECTED_HOST?.trim().toLowerCase(), database = env.PET_DB_EXPECTED_NAME?.trim(), marker = env.PET_DB_MARKER?.trim();
  return host && database && marker ? { host, database, marker } : null;
}

export function checkPetDatabaseUrl(raw: string | undefined, exp: PetDbExpectation | null): Check {
  if (!exp) return { ok: false, reason: "faltan PET_DB_EXPECTED_HOST, PET_DB_EXPECTED_NAME o PET_DB_MARKER" };
  if (!MARKER_RE.test(exp.marker)) return { ok: false, reason: "marcador con formato inválido" };
  let url: URL;
  try { url = new URL(String(raw ?? "")); } catch { return { ok: false, reason: "DATABASE_URL inválida" }; }
  if (url.protocol !== "postgresql:" && url.protocol !== "postgres:") return { ok: false, reason: "protocolo no PostgreSQL" };
  if (url.hostname.toLowerCase() !== exp.host) return { ok: false, reason: "host distinto del esperado" };
  if (decodeURIComponent(url.pathname.replace(/^\//, "")) !== exp.database) return { ok: false, reason: "base distinta de la esperada" };
  // Parámetros estilo libpq podrían redirigir la conexión a otro host o base.
  for (const k of url.searchParams.keys()) if (["host", "hostaddr", "dbname", "service", "options"].includes(k.toLowerCase())) return { ok: false, reason: `parámetro no permitido (${k})` };
  return { ok: true };
}

// Verificación completa: URL + lo que la base conectada declara de sí misma.
export async function checkPetDatabaseIdentity(env: Env = process.env, db?: PrismaClient): Promise<Check> {
  const exp = expectedPetDb(env);
  const url = checkPetDatabaseUrl(env.DATABASE_URL, exp);
  if (!url.ok) return url;
  try {
    const client = db ?? (await import("../prisma")).prisma;
    const [row] = await client.$queryRawUnsafe<{ db: string; setting: string | null; comment: string | null }[]>(PET_MARKER_SQL);
    if (row?.db !== exp!.database) return { ok: false, reason: "la base conectada no coincide" };
    if (petMarkerFrom(row, exp!.host) !== exp!.marker) return { ok: false, reason: "marcador de identidad ausente o distinto" };
    return { ok: true };
  } catch {
    return { ok: false, reason: "no se pudo verificar la base" };
  }
}
