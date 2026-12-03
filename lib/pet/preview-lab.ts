import type { PrismaClient } from "@prisma/client";
import { checkPetDatabaseIdentity } from "./db-guard";

// Compuerta de las funciones exclusivas del Preview de laboratorio (fotos en la base y buzón simulado, etapa 9.2).
// Exige VERCEL_ENV=preview, Pet habilitado y la base Pet verificada en vivo (host, nombre y marcador).
// Nunca en producción. Solo se recuerda un resultado positivo, por identidad esperada y durante 5 minutos.
type Env = Record<string, string | undefined>;
type Check = { ok: true } | { ok: false; reason: string };
const verified = new Map<string, number>();
export const resetPreviewLabCacheForTests = () => verified.clear();

export function previewLabConfigured(env: Env = process.env): Check {
  if (env.VERCEL_ENV === "production") return { ok: false, reason: "no disponible en producción" };
  if (env.VERCEL_ENV !== "preview") return { ok: false, reason: "solo en el Preview de laboratorio" };
  if (env.PET_ENABLED !== "1") return { ok: false, reason: "Pet deshabilitado" };
  return { ok: true };
}

export async function previewLabVerified(env: Env = process.env, db?: PrismaClient): Promise<Check> {
  const conf = previewLabConfigured(env);
  if (!conf.ok) return conf;
  const key = [env.DATABASE_URL, env.PET_DB_EXPECTED_HOST, env.PET_DB_EXPECTED_NAME, env.PET_DB_MARKER].join("|");
  if ((verified.get(key) ?? 0) > Date.now()) return { ok: true };
  const r = await checkPetDatabaseIdentity(env, db);
  if (r.ok) verified.set(key, Date.now() + 300_000);
  return r;
}
