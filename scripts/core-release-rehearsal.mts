// SmartNFC Core · E1.9/E1.6 — ensayo de la migración de publicación sobre una base DESECHABLE que ya tiene el esquema y datos
// ficticios de `main`. Comprueba que ninguna fila existente cambia, mide el bloqueo que ve un cliente mientras se migra y,
// con --falla, provoca un fallo por bloqueo y ensaya la recuperación.
//
//   REHEARSAL_DATABASE_URL=postgresql://…@127.0.0.1:55434/…disposable npx tsx scripts/core-release-rehearsal.mts [--falla]
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { checkDisposableDatabaseUrl } from "./tests/helpers/test-database";

const url = process.env.REHEARSAL_DATABASE_URL ?? "";
if (!checkDisposableDatabaseUrl(url, { requireNameIncludes: "disposable" }).ok) { console.error("Solo una base desechable en loopback."); process.exit(1); }
const FIRST = "20261215120000_core_product_identity";
const all = readdirSync("prisma/migrations", { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();
const core = all.filter(n => n >= FIRST);
const db = new PrismaClient({ datasourceUrl: url, log: [] });
const ok = (c: boolean, m: string) => { console.log(`${c ? "✔" : "✖"} ${m}`); if (!c) process.exitCode = 1; };
const prisma = (...args: string[]) => new Promise<{ code: number; out: string }>(res => {
  const p = spawn(process.execPath, ["node_modules/prisma/build/index.js", ...args], { env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url } });
  let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d); p.on("close", code => res({ code: code ?? 1, out }));
});
const tables = async () => (await db.$queryRaw<{ n: string }[]>`SELECT tablename AS n FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations' ORDER BY 1`).map(r => r.n);
async function fingerprint(names: string[]) {
  const o: Record<string, string> = {};
  for (const n of names) { const [r] = await db.$queryRawUnsafe<{ h: string }[]>(`SELECT count(*) || ':' || md5(coalesce(string_agg(x, '|' ORDER BY x), '')) AS h FROM (SELECT t::text AS x FROM "${n}" t) s`); o[n] = r.h; }
  return o;
}
const history = () => db.$queryRaw<{ migration_name: string; ok: boolean }[]>`SELECT migration_name, (finished_at IS NOT NULL AND rolled_back_at IS NULL) AS ok FROM "_prisma_migrations" WHERE rolled_back_at IS NULL ORDER BY 1`;

const before = await tables(); const f0 = await fingerprint(before);
const h0 = (await history()).map(r => r.migration_name);
ok(JSON.stringify(all.filter(n => !h0.includes(n))) === JSON.stringify(core), `pendientes: exactamente las ${core.length} de Core (${h0.length} ya aplicadas)`);
console.log(`  ${before.length} tablas, ${Object.values(f0).reduce((n, h) => n + Number(h.split(":")[0]), 0)} filas ficticias`);

if (process.argv.includes("--falla")) {
  // Una transacción larga sobre PetTag impide el bloqueo: la primera migración debe rendirse a los 5 s sin dejar nada.
  let release!: () => void; const gate = new Promise<void>(r => { release = r; }); let held!: () => void; const ready = new Promise<void>(r => { held = r; });
  const blocker = db.$transaction(async tx => { await tx.$executeRawUnsafe(`LOCK TABLE "PetTag" IN ROW EXCLUSIVE MODE`); held(); await gate; }, { timeout: 120_000 });
  await ready; const t = Date.now(); const r = await prisma("migrate", "deploy"); release(); await blocker;
  ok(r.code !== 0 && /lock timeout|55P03/i.test(r.out), `con PetTag ocupada la migración se rinde (${((Date.now() - t) / 1000).toFixed(1)} s) en ${/Migration name: (\S+)/.exec(r.out)?.[1] ?? "?"}`);
  ok(JSON.stringify(await tables()) === JSON.stringify(before) && JSON.stringify(await fingerprint(before)) === JSON.stringify(f0), "no quedó ninguna tabla ni cambio a medias");
  const again = await prisma("migrate", "deploy"); ok(again.code !== 0 && /P3009/.test(again.out), "Prisma se niega a continuar hasta resolver la fallida (P3009)");
  const res = await prisma("migrate", "resolve", "--rolled-back", FIRST); ok(res.code === 0, `resolve --rolled-back ${FIRST}`);
}

// Tráfico de clientes durante la migración: una escritura y una lectura sobre PetTag cada 20 ms.
let stop = false; let worst = 0; let n = 0; const errors: string[] = [];
const traffic = (async () => { const c = new PrismaClient({ datasourceUrl: url, log: [] });
  while (!stop) { const t = Date.now(); try { await c.$executeRaw`UPDATE "PetTag" SET "updatedAt" = "updatedAt" WHERE id = (SELECT id FROM "PetTag" WHERE status = 'UNASSIGNED' LIMIT 1)`; await c.petTag.count({ where: { status: "ACTIVE" } }); n++; } catch (e) { errors.push(String(e).slice(0, 200)); }
    worst = Math.max(worst, Date.now() - t); await new Promise(r => setTimeout(r, 20)); } await c.$disconnect(); })();
await new Promise(r => setTimeout(r, 500)); const t0 = Date.now(); const r = await prisma("migrate", "deploy"); const ms = Date.now() - t0;
await new Promise(x => setTimeout(x, 300)); stop = true; await traffic;
ok(r.code === 0, `prisma migrate deploy en ${(ms / 1000).toFixed(1)} s${r.code ? `\n${r.out.slice(-800)}` : ""}`);
ok(!errors.length, `${n} operaciones de clientes durante la migración sin errores; la más lenta esperó ${worst} ms${errors[0] ? ` — ${errors[0]}` : ""}`);
const f1 = await fingerprint(before); const changed = before.filter(x => f0[x] !== f1[x]);
ok(!changed.length, changed.length ? `cambiaron: ${changed.join(", ")}` : `las ${before.length} tablas anteriores quedaron idénticas, fila por fila`);
const h1 = await history(); ok(h1.length === all.length && h1.every(x => x.ok), `${h1.length} migraciones completas, 0 pendientes`);
const added = (await tables()).filter(x => !before.includes(x)); console.log(`  ${added.length} tablas nuevas: ${added.join(", ")}`);
const skus = await db.productSku.findMany({ select: { specStatus: true } }); ok(skus.length === 8 && skus.every(s => s.specStatus === "REFERENCE"), "8 SKU, todos en REFERENCE");
for (const x of added.filter(a => a !== "ProductSku")) { const [c] = await db.$queryRawUnsafe<{ n: bigint }[]>(`SELECT count(*) AS n FROM "${x}"`); if (Number(c.n)) ok(false, `${x} debía quedar vacía`); }
const trg = await db.$queryRaw<{ t: string; n: bigint }[]>`SELECT c.relname AS t, count(*) AS n FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid WHERE NOT g.tgisinternal AND (c.relname LIKE 'Product%' OR c.relname LIKE 'PetTag%' OR c.relname = 'ActivationCardKeyAuthorization') GROUP BY 1 ORDER BY 1`;
console.log(`  disparadores: ${trg.map(x => `${x.t} ${x.n}`).join(", ")}`);
const diff = await prisma("migrate", "diff", "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"); ok(diff.code === 0, "sin diferencias entre la base y schema.prisma");
await db.$disconnect();
