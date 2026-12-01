import { randomUUID } from "node:crypto";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Prisma, PrismaClient } from "@prisma/client";

// Semilla ficticia del Preview de laboratorio SmartNFC Pet (etapa 9.3). Antes de cargar Prisma exige el archivo de
// variables verificado y la identidad en vivo de DATABASE_URL (base y marcador exactos, sin caché). Ejecución única:
// se niega ante datos preexistentes, una semilla parcial o una ya completada; nunca borra ni reintenta. Credenciales y
// códigos solo en --accounts-out (fuera de los repositorios).
// Uso: npx tsx scripts/pet/seed-preview.ts --vars <pet-preview.vars> --accounts-out <archivo nuevo>

export const SEED_LOCK_KEY = "smartnfc-pet-seed-preview";
const STARTED = "PET_PREVIEW_SEED_STARTED", COMPLETED = "PET_PREVIEW_SEED_COMPLETED";
type Db = PrismaClient | Prisma.TransactionClient;
export type PreviewSeedState = { users: number; companies: number; pets: number; tags: number; batches: number; started: number; completed: number };

/** Estado relevante para sembrar: datos núcleo y registros de ejecuciones anteriores (AdminAuditLog). */
export async function previewSeedState(db: Db): Promise<PreviewSeedState> {
  return {
    users: await db.user.count(), companies: await db.company.count(), pets: await db.pet.count(),
    tags: await db.petTag.count(), batches: await db.petTagBatch.count(),
    started: await db.adminAuditLog.count({ where: { action: STARTED } }),
    completed: await db.adminAuditLog.count({ where: { action: COMPLETED } }),
  };
}

export function previewSeedBlockers(s: PreviewSeedState): string[] {
  const b: string[] = [];
  if (s.started > s.completed) b.push("semilla parcial detectada (iniciada y no completada): revisar manualmente; no se borra ni se reintenta");
  else if (s.completed > 0) b.push("la semilla del Preview ya se completó; no se repite");
  if (s.users || s.companies || s.pets || s.tags || s.batches)
    b.push(`datos preexistentes (usuarios ${s.users}, empresas ${s.companies}, mascotas ${s.pets}, chapitas ${s.tags}, lotes ${s.batches})`);
  return b;
}

/**
 * Reclama la ejecución única. Bloqueo consultivo de transacción (válido con el pooler en modo transacción, a diferencia
 * de uno de sesión) + comprobación del estado + registro durable de inicio, todo en una transacción: dos ejecuciones
 * simultáneas se serializan y la segunda ve la primera como iniciada.
 */
export async function claimPreviewSeed(db: PrismaClient, runId: string, actor: string) {
  return db.$transaction(async tx => {
    await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('${SEED_LOCK_KEY}'))::text`);
    const failures = previewSeedBlockers(await previewSeedState(tx));
    if (failures.length) return { ok: false as const, failures };
    await tx.adminAuditLog.create({ data: { actorUserId: actor, action: STARTED, entityType: "PetPreviewSeed", entityId: runId } });
    return { ok: true as const, failures: [] as string[] };
  }, { maxWait: 15_000, timeout: 60_000 });
}

/** Cierra la ejecución con un resumen sin datos personales ni credenciales. */
export async function completePreviewSeed(db: PrismaClient, runId: string, actor: string) {
  const s = await previewSeedState(db);
  await db.adminAuditLog.create({ data: { actorUserId: actor, action: COMPLETED, entityType: "PetPreviewSeed", entityId: runId,
    metadata: JSON.stringify({ users: s.users, pets: s.pets, tags: s.tags, batches: s.batches }) } });
}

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

  // El archivo de credenciales se reserva antes de reclamar: si no se puede crear, no se siembra nada.
  try { writeFileSync(outFile, "", { encoding: "utf8", mode: 0o600, flag: "wx" }); }
  catch { return { ok: false, failures: ["no se pudo reservar el archivo de credenciales"] }; }

  // Import diferido: Prisma se carga solo después de verificar el destino.
  const db: PrismaClient = (await import("../../lib/prisma")).prisma;
  let claimed = false;
  try {
    const repo = await import("../../lib/pet/repo");
    const runId = randomUUID();
    const claim = await claimPreviewSeed(db, runId, repo.PET_SYSTEM_ACTOR);
    if (!claim.ok) return { ok: false, failures: claim.failures };
    claimed = true;
    const bcrypt = (await import("bcryptjs")).default;
    const { seedFictitiousPetLab } = await import("./seed-data");
    const { lines, accounts } = await seedFictitiousPetLab({ db, repo, bcrypt,
      header: `SmartNFC Pet · cuentas ficticias del Preview de laboratorio (${r.env.NEXT_PUBLIC_APP_URL}). No compartir ni reutilizar.` });
    writeFileSync(outFile, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
    await completePreviewSeed(db, runId, repo.PET_SYSTEM_ACTOR);
    return { ok: true, failures: [], accounts };
  } catch {
    return { ok: false, failures: [claimed ? "la semilla falló después de iniciarse: estado parcial registrado; revisar manualmente (no se borra ni se reintenta)" : "no se pudo iniciar la semilla (nada sembrado)"] };
  } finally {
    if (!claimed) rmSync(outFile, { force: true }); // reserva vacía sin uso
    await db.$disconnect();
  }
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
