// B2.2 · Rutina de conservación del registro comercial (preparada, NO programada ni activada).
// Uso:  tsx scripts/commercial-retention.ts                 → DRY RUN (solo lectura, por defecto)
//       tsx scripts/commercial-retention.ts --execute --confirm=ANONIMIZAR
//       (además exige COMMERCIAL_RETENTION_EXECUTE_ENABLED=1; sin eso no modifica nada)
// Antes de operar muestra el destino (host y nombre de la base, sin credenciales). No agrega tareas a vercel.json.
import { planCommercialRetention, executeCommercialRetention } from "../lib/commercial-requests/retention-store";
import { RETENTION_SYSTEM_ACTOR } from "../lib/commercial-requests/retention";
import { prisma } from "../lib/prisma";

async function main() {
  const execute = process.argv.includes("--execute");
  const confirm = process.argv.find(a => a.startsWith("--confirm="))?.slice("--confirm=".length) ?? "";
  const [{ db, host }] = await prisma.$queryRawUnsafe<{ db: string; host: string | null }[]>("select current_database() db, inet_server_addr()::text host");
  console.log(`Destino: ${host ?? "socket local"} / ${db}`);
  if (!execute) {
    const p = await planCommercialRetention();
    console.log(JSON.stringify({ mode: "DRY_RUN", evaluatedAt: p.evaluatedAt, counts: p.counts }, null, 2));
    return;
  }
  const r = await executeCommercialRetention({ actorUserId: RETENTION_SYSTEM_ACTOR, confirm });
  console.log(JSON.stringify({ mode: "EXECUTE", runId: r.runId, anonymized: r.anonymized, counts: r.plan.counts }, null, 2));
}

main().catch(e => { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());
