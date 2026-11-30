import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";

// Semilla ficticia del Preview de laboratorio SmartNFC Pet (etapa 9.3). Antes de cargar Prisma exige el archivo de
// variables verificado y la identidad en vivo de DATABASE_URL (base y marcador exactos, sin caché). Se niega si la base
// contiene usuarios fuera de *.test. Credenciales y códigos solo en --accounts-out (fuera de los repositorios).
// Uso: npx tsx scripts/pet/seed-preview.ts --vars <pet-preview.vars> --accounts-out <archivo nuevo>
export async function seedPreview(varsFile: string, outFile: string, opts: { live?: (env: Record<string, string>, keys: string[]) => Promise<{ ok: boolean; failures: string[] }> } = {}) {
  if (/smartnfc-pet-lab|super-tarjetasnfc/i.test(resolve(outFile))) return { ok: false, failures: ["--accounts-out debe estar fuera de los repositorios"] };
  if (existsSync(outFile)) return { ok: false, failures: ["el archivo de credenciales ya existe; no se sobrescribe"] };
  const { verifyEnvFile } = await import("./verify-preview-env.mjs");
  const r = await verifyEnvFile(varsFile, { checkDb: true, ...(opts.live ? { live: opts.live } : {}) });
  if (!r.ok) return { ok: false, failures: r.failures };
  for (const k of Object.keys(process.env)) if (/^(DATABASE_URL|DIRECT_URL|POSTGRES_|PG|NEON_)/.test(k)) delete process.env[k];
  process.env.DATABASE_URL = r.env.DATABASE_URL; // solo el destino verificado, con el rol de aplicación
  process.env.PET_ACTIVATION_PEPPER = r.env.PET_ACTIVATION_PEPPER; // los códigos privados deben validarse en el Preview
  for (const k of ["PET_ENABLED", "PET_DB_EXPECTED_HOST", "PET_DB_EXPECTED_NAME", "PET_DB_MARKER"] as const) process.env[k] = r.env[k]; // módulo Pet activo (cupos)

  // Import diferido: Prisma se carga solo después de verificar el destino.
  const db: PrismaClient = (await import("../../lib/prisma")).prisma;
  try {
    const foreign = await db.user.count({ where: { NOT: { email: { endsWith: ".test" } } } });
    if (foreign > 0) return { ok: false, failures: ["la base contiene usuarios fuera de *.test; no se siembra"] };
    const repo = await import("../../lib/pet/repo");
    const bcrypt = (await import("bcryptjs")).default;
    const { seedFictitiousPetLab } = await import("./seed-data");
    const { lines, accounts } = await seedFictitiousPetLab({ db, repo, bcrypt,
      header: `SmartNFC Pet · cuentas ficticias del Preview de laboratorio (${r.env.NEXT_PUBLIC_APP_URL}). No compartir ni reutilizar.` });
    writeFileSync(outFile, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600, flag: "wx" });
    return { ok: true, failures: [], accounts };
  } finally { await db.$disconnect(); }
}

if (require.main === module) {
  const argv = process.argv.slice(2), get = (k: string) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : undefined; };
  const vars = get("--vars"), out = get("--accounts-out");
  (async () => {
    if (!vars || !out) { console.error("Uso: --vars <pet-preview.vars> --accounts-out <archivo>"); process.exit(1); }
    const r = await seedPreview(vars, out);
    if (!r.ok) { console.error("[pet-seed] rechazado:"); for (const f of r.failures) console.error(`  - ${f}`); process.exit(1); }
    console.log(`[pet-seed] semilla aplicada: ${r.accounts} tutores ficticios + SUPERADMIN ficticio; credenciales fuera del repositorio.`);
  })().catch(() => { console.error("[pet-seed] error al sembrar (sin detalles para no exponer datos)"); process.exit(1); });
}
