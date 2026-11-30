// Migración de la base del Preview de laboratorio SmartNFC Pet (etapa 9.2). Antes de cualquier escritura exige:
// configuración completa válida (incluida DIRECT_URL con el rol propietario) e identidad en vivo de DATABASE_URL y
// DIRECT_URL (base y marcador exactos). Solo entonces ejecuta `prisma migrate deploy` contra DIRECT_URL.
//   node scripts/pet/migrate-preview.mjs --vars <archivo> [--dry-run]
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { verifyEnvFile } from "./verify-preview-env.mjs";

/** @param {string} path @param {{ dryRun?: boolean, run?: any, live?: any }} [opts] */
export async function migratePreview(path, { dryRun = false, run = spawnSync, live } = {}) {
  const r = await verifyEnvFile(path, { checkDb: true, migrate: true, ...(live ? { live } : {}) });
  if (!r.ok) return { ok: false, failures: r.failures, migrated: false };
  if (dryRun) return { ok: true, failures: [], migrated: false };
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(DATABASE_URL|DIRECT_URL|POSTGRES_|PG|NEON_)/.test(k)) delete env[k];
  env.DATABASE_URL = r.env.DIRECT_URL; // solo el destino verificado
  const p = run("npx", ["prisma", "migrate", "deploy"], { env, stdio: "inherit", shell: process.platform === "win32" });
  return { ok: p.status === 0, failures: p.status === 0 ? [] : ["prisma migrate deploy falló"], migrated: p.status === 0 };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const argv = process.argv.slice(2), i = argv.indexOf("--vars");
  if (i < 0 || !argv[i + 1]) { console.error("Uso: --vars <archivo> [--dry-run]"); process.exit(1); }
  const r = await migratePreview(argv[i + 1], { dryRun: argv.includes("--dry-run") });
  if (!r.ok) { console.error("[pet-preview] migración rechazada:"); for (const f of r.failures) console.error(`  - ${f}`); process.exit(1); }
  console.log(r.migrated ? "[pet-preview] migraciones aplicadas" : "[pet-preview] destino verificado (simulación: no se migró)");
}
