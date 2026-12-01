import { petMaintenance } from "../../lib/pet/maintenance";
import { prisma } from "../../lib/prisma";

// Uso: npx tsx scripts/pet/maintenance.ts            → diagnóstico, sin modificaciones
//      npx tsx scripts/pet/maintenance.ts --apply    → aplica (exige PET_DB_EXPECTED_HOST, PET_DB_EXPECTED_NAME, PET_DB_MARKER)
// No imprime URLs ni credenciales. No está programado en Vercel Cron.
(async () => {
  const apply = process.argv.includes("--apply");
  try {
    console.log(JSON.stringify(await petMaintenance({ apply }), null, 2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Error de mantenimiento.");
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
})();
