import { notFound } from "next/navigation";
import { connection } from "next/server";
import { checkPetDatabaseIdentity } from "./db-guard";

// Interruptor maestro de SmartNFC Pet (C2). Deshabilitado salvo PET_ENABLED=1 explícito.
// Cada página, API y acción de servidor de Pet lo valida en servidor; ocultar menús es solo cosmético.
type Env = Record<string, string | undefined>;
export const petFlagOn = (env: Env = process.env) => env.PET_ENABLED === "1";
export const isProductionDeployment = (env: Env = process.env) => env.VERCEL_ENV === "production";
export const PET_UNAVAILABLE = "SmartNFC Pet no está disponible.";

// En Preview, Pet además exige una base independiente verificada (host, base y marcador exactos).
// Solo se recuerda el resultado positivo: un fallo se vuelve a comprobar en la siguiente solicitud.
let previewVerified = false;
export async function petAvailable(env: Env = process.env): Promise<boolean> {
  if (!petFlagOn(env)) return false;
  if (env.VERCEL_ENV !== "preview") return true;
  if (previewVerified) return true;
  const r = await checkPetDatabaseIdentity(env);
  if (!r.ok) console.error("[pet] Preview sin base Pet verificada:", r.reason);
  return (previewVerified = r.ok);
}

// Las páginas Pet se resuelven siempre en tiempo de solicitud: el interruptor es de ejecución, no de compilación
// (sin connection() el build prerenderizaba un 404 estático que persistía aunque luego se habilitara Pet).
export async function requirePetPage() {
  await connection();
  if (!(await petAvailable())) notFound();
}
