import { checkPetDatabaseIdentity } from "../../lib/pet/db-guard";
import { prisma } from "../../lib/prisma";

// Verificación previa obligatoria antes de migrar o habilitar Pet en una base independiente (Preview).
// Exige PET_DB_EXPECTED_HOST, PET_DB_EXPECTED_NAME, PET_DB_MARKER y que DATABASE_URL y la base conectada
// coincidan exactamente. No imprime la URL ni credenciales. Código de salida distinto de 0 si no coincide.
(async () => {
  const r = await checkPetDatabaseIdentity(process.env, prisma);
  await prisma.$disconnect();
  if (!r.ok) { console.error(`Base Pet NO verificada: ${r.reason}. No migrar ni habilitar Pet.`); process.exit(1); }
  console.log("Base Pet verificada (host, base y marcador exactos).");
})();
