// Verificador previo al despliegue del Preview de laboratorio SmartNFC Pet (etapa 9.2). Falla cerrado.
// Nunca imprime valores, solo nombres de variables y motivos.
//   node scripts/pet/verify-preview-env.mjs --vars <archivo> [--check-db] [--migrate]
//     Verifica el archivo de variables que se cargará en el proyecto Vercel Pet (lista blanca estricta).
//     --check-db conecta a DATABASE_URL (y DIRECT_URL con --migrate) y exige base y marcador exactos.
//   node scripts/pet/verify-preview-env.mjs --build
//     En prebuild: sin efecto salvo en Vercel con PET_ENABLED=1; ahí exige la configuración completa del Preview.
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { PET_MARKER_SQL, petMarkerFrom, parseEnvFile, verifyPreviewConfig } from "../../lib/pet/preview-config.mjs";

// Identidad declarada por la propia base: nombre y marcador (PET_MARKER_SQL). Solo lectura.
export async function verifyLiveIdentity(env, keys = ["DATABASE_URL"]) {
  const { PrismaClient } = await import("@prisma/client");
  const failures = [];
  for (const key of keys) {
    const client = new PrismaClient({ datasources: { db: { url: env[key] } } });
    try {
      const [row] = await client.$queryRawUnsafe(PET_MARKER_SQL);
      if (row?.db !== env.PET_DB_EXPECTED_NAME) failures.push(`${key}: la base conectada no coincide`);
      else if (petMarkerFrom(row, new URL(env[key]).hostname) !== env.PET_DB_MARKER) failures.push(`${key}: marcador de identidad ausente o distinto`);
    } catch { failures.push(`${key}: no se pudo verificar la base`); }
    finally { await client.$disconnect().catch(() => undefined); }
  }
  return { ok: failures.length === 0, failures };
}

/** @param {string} path @param {{ checkDb?: boolean, migrate?: boolean, live?: any }} [opts] */
export async function verifyEnvFile(path, { checkDb = false, migrate = false, live = verifyLiveIdentity } = {}) {
  let env;
  try { env = parseEnvFile(readFileSync(path, "utf8")); } catch { return { ok: false, failures: ["no se pudo leer el archivo de variables"] }; }
  const r = verifyPreviewConfig(env, { mode: "file", migrate });
  if (!r.ok || !checkDb) return { ...r, env };
  const l = await live(env, migrate ? ["DATABASE_URL", "DIRECT_URL"] : ["DATABASE_URL"]);
  return { ...l, env };
}

function report(r) {
  if (r.ok) { console.log("[pet-preview] configuración verificada"); return 0; }
  console.error("[pet-preview] configuración rechazada:");
  for (const f of r.failures) console.error(`  - ${f}`);
  return 1;
}

async function main(argv) {
  if (argv.includes("--build")) {
    const onVercel = process.env.VERCEL === "1" || !!process.env.VERCEL_ENV;
    if (!onVercel || process.env.PET_ENABLED !== "1") return 0; // sin efecto en builds comerciales o locales
    if (process.env.VERCEL_ENV === "production") { console.error("[pet-preview] SmartNFC Pet no está autorizado en producción."); return 1; }
    return report(verifyPreviewConfig(process.env, { mode: "build" }));
  }
  const i = argv.indexOf("--vars");
  if (i < 0 || !argv[i + 1]) { console.error("Uso: --vars <archivo> [--check-db] [--migrate] | --build"); return 1; }
  const r = await verifyEnvFile(argv[i + 1], { checkDb: argv.includes("--check-db"), migrate: argv.includes("--migrate") });
  return report(r);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) process.exit(await main(process.argv.slice(2)));
