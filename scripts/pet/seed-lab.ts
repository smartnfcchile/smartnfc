import { selectDisposableDatabase } from "../tests/helpers/test-database";
import { writeFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";

// Datos ficticios del laboratorio SmartNFC Pet. Solo PostgreSQL desechable en loopback cuyo
// nombre incluya "pet_disposable"; nunca Neon. Las contraseñas y los códigos de chapitas se
// escriben únicamente en el archivo indicado (fuera del repositorio) y nunca en la consola.
// Uso: PET_SEED_DATABASE_URL=... PET_LAB_ACCOUNTS_FILE=... tsx scripts/pet/seed-lab.ts
const url = selectDisposableDatabase(process.env.PET_SEED_DATABASE_URL, { requireNameIncludes: "pet_disposable" });
const outFile = process.env.PET_LAB_ACCOUNTS_FILE;
if (!outFile || /smartnfc-pet-lab|super-tarjetasnfc/i.test(outFile)) throw new Error("PET_LAB_ACCOUNTS_FILE debe apuntar fuera de los repositorios.");
process.env.DATABASE_URL = url;

async function main() {
  // Import diferido: la guarda de base desechable se evalúa antes de cargar Prisma.
  const db: PrismaClient = (await import("../../lib/prisma")).prisma;
  const repo = await import("../../lib/pet/repo");
  const bcrypt = (await import("bcryptjs")).default;
  const { seedFictitiousPetLab } = await import("./seed-data");
  const { lines, accounts } = await seedFictitiousPetLab({ db, repo, bcrypt, header: "SmartNFC Pet · cuentas ficticias del laboratorio (solo http://localhost:3100). No compartir ni reutilizar." });
  writeFileSync(outFile!, lines.join("\n") + "\n", { encoding: "utf8", mode: 0o600 });
  await db.$disconnect();
  console.log(`Semilla aplicada: ${accounts} cuentas ficticias. Credenciales escritas fuera del repositorio.`);
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
