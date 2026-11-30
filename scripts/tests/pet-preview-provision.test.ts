import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { PrismaClient } from "@prisma/client";

// Etapa 9.3: aprovisionamiento de la base del Preview Pet. Se reproduce el modelo de Neon en el clúster desechable
// local (propietario sin superusuario, dueño de una base vacía) y se prueba el mismo código que se usará en Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 9.3: aprovisionamiento del Preview", { skip: !allowed }, async t => {
  const sfx = randomUUID().replace(/-/g, "").slice(0, 8);
  const names = { owner: `pet_owner_t${sfx}`, app: `pet_app_t${sfx}`, database: `pet_provision_disposable_${sfx}` };
  const ownerPw = randomBytes(24).toString("base64url"), appPw = randomBytes(24).toString("base64url");
  const base = new URL(raw!);
  const urlFor = (user: string, pw: string) => { const u = new URL(base); u.username = user; u.password = pw; u.pathname = `/${names.database}`; return u.toString(); };
  const ownerUrl = urlFor(names.owner, ownerPw), appUrl = urlFor(names.app, appPw);
  const { PrismaClient: PC } = require("@prisma/client") as typeof import("@prisma/client");
  const admin = new PC({ datasources: { db: { url: raw! } } });
  const prov = await import("../pet/provision-preview.mjs");
  const cfgMod = require("../../lib/pet/preview-config.mjs") as typeof import("../../lib/pet/preview-config.mjs");
  const clients: PrismaClient[] = [];
  const connect = async (url: string) => { const c = new PC({ datasources: { db: { url } } }); clients.push(c); return c; };
  const tmp = mkdtempSync(join(tmpdir(), "pet-provision-"));
  const logged: string[] = [];
  for (const k of ["log", "error", "warn"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }

  await admin.$executeRawUnsafe(`CREATE ROLE "${names.owner}" LOGIN CREATEROLE NOSUPERUSER PASSWORD '${ownerPw}'`);
  await admin.$executeRawUnsafe(`CREATE DATABASE "${names.database}" OWNER "${names.owner}"`);
  try {
    const host = "ep-sweet-night-bc5vbw3l.c-16.us-east-1.aws.neon.tech";
    const neon = (user: string, h = host, q = "?sslmode=require&channel_binding=require", db = "smartnfc_pet_lab") => `postgresql://${user}:${"p" + sfx}@${h}/${db}${q}`;

    await t.test("cadena del propietario: solo host directo exacto, rol y base esperados, TLS", () => {
      const ok = prov.checkOwnerUrl(neon("pet_lab_owner"), host);
      assert.ok(ok.ok && ok.url!.endsWith("/smartnfc_pet_lab?sslmode=require&sslaccept=strict") && !ok.url!.includes("channel_binding"));
      const bad: [string, string, RegExp][] = [
        [neon("pet_lab_owner", "ep-sweet-night-bc5vbw3l-pooler.c-16.us-east-1.aws.neon.tech"), "ep-sweet-night-bc5vbw3l-pooler.c-16.us-east-1.aws.neon.tech", /sin pooler/],
        [neon("pet_lab_owner", "ep-otro-proyecto-123.c-16.us-east-1.aws.neon.tech"), host, /host distinto/],
        [neon("neondb_owner"), host, /pet_lab_owner/],
        [neon("pet_lab_app"), host, /pet_lab_owner/],
        [neon("pet_lab_owner", host, "?sslmode=require", "neondb"), host, /smartnfc_pet_lab/],
        [neon("pet_lab_owner", host, "?sslmode=disable"), host, /TLS/],
        [neon("pet_lab_owner", host, ""), host, /sslmode/],
        [neon("pet_lab_owner", host, "?sslmode=require&host=otro"), host, /no permitido/],
        [neon("pet_lab_owner", host, "?sslmode=require&sslaccept=accept_invalid_certs"), host, /certificado verificado/],
        [neon("pet_lab_owner", "127.0.0.1"), "127.0.0.1", /host directo de Neon/],
        ["$dir = \"C:\\x\"\nNew-Item -ItemType Directory", host, /inválida/],
      ];
      for (const [u, h, re] of bad) assert.match(prov.checkOwnerUrl(u, h).failures.join("; "), re, u.slice(0, 60));
      assert.equal(prov.pooledHost(host), "ep-sweet-night-bc5vbw3l-pooler.c-16.us-east-1.aws.neon.tech");
    });

    await t.test("configuración generada: pasa el verificador del Preview, cupo de fotos 20 MB, secretos independientes", () => {
      const origin = "https://smartnfc-pet-lab-preview.vercel.app";
      const a = prov.generateConfig({ ownerUrl: prov.checkOwnerUrl(neon("pet_lab_owner"), host).url!, directHost: host, origin });
      const b = prov.generateConfig({ ownerUrl: prov.checkOwnerUrl(neon("pet_lab_owner"), host).url!, directHost: host, origin });
      assert.deepEqual(a.failures, []);
      assert.equal(a.vars.PET_PHOTO_QUOTA_MB, "20");
      assert.equal((a.vars as Record<string, string>).DIRECT_URL, undefined, "DIRECT_URL nunca en las variables de Vercel");
      assert.match(a.marker, /^smartnfc-pet-[a-z0-9-]{8,64}$/);
      for (const k of ["NEXTAUTH_SECRET", "PET_ACTIVATION_PEPPER", "IP_HASH_SECRET", "PET_DB_MARKER"] as const) assert.notEqual(a.vars[k], b.vars[k]);
      assert.notEqual(a.appPassword, b.appPassword);
      const local = require("node:fs").readFileSync("C:/Users/new/pg16-portable/local-test.env", "utf8") as string;
      for (const v of [a.vars.NEXTAUTH_SECRET, a.vars.PET_ACTIVATION_PEPPER, a.vars.IP_HASH_SECRET, a.appPassword]) assert.ok(!local.includes(v), "no reutiliza secretos locales");
      assert.equal(cfgMod.verifyPreviewConfig(a.migrateVars, { mode: "file", migrate: true }).ok, true);
      const plan = prov.buildPlan({ marker: a.marker, verifier: prov.scramVerifier(a.appPassword) }).join("\n");
      assert.ok(!plan.includes(a.appPassword), "la contraseña en claro nunca va en el SQL");
      assert.match(plan, /PASSWORD 'SCRAM-SHA-256\$4096:/);
      // Neon: contraseña original solo en CREATE ROLE; el plan mostrado nunca la incluye.
      const neonPlan = prov.buildPlan({ marker: a.marker, plaintext: a.appPassword });
      assert.deepEqual(neonPlan.map((st, i) => [i, st.includes(a.appPassword)]).filter(([, x]) => x).map(([i]) => i), [0]);
      assert.ok(neonPlan[0].startsWith('CREATE ROLE "pet_lab_app" LOGIN NOSUPERUSER'));
      assert.ok(!prov.buildPlan({ marker: "x" }).join().includes(a.appPassword));
      assert.match(prov.buildPlan({ marker: "x" })[0], /PASSWORD '<contraseña redactada>'$/);
      assert.throws(() => prov.buildPlan({ marker: "x", verifier: "v", plaintext: "p" }));
      assert.match(a.vars.DATABASE_URL, /\?sslmode=require&sslaccept=strict$/);
    });

    const plan = (marker: string) => prov.buildPlan({ ...names, marker, verifier: prov.scramVerifier(appPw) });
    const marker = `smartnfc-pet-lab-${randomBytes(8).toString("hex")}`;
    const owner = await connect(ownerUrl);

    await t.test("inspección y bloqueos: base vacía apta; cualquier desvío bloquea", async () => {
      const s = await prov.inspectDatabase(owner, names);
      assert.deepEqual([s.db, s.user, s.dbOwner, s.isSuper, s.canCreateRole, s.publicTables, s.appRoleExists, s.marker], [names.database, names.owner, names.owner, false, true, 0, false, ""]);
      assert.deepEqual(prov.provisionBlockers(s, names), []);
      assert.match(prov.provisionBlockers({ ...s, publicTables: 3 }, names).join(), /no está vacía/);
      assert.match(prov.provisionBlockers({ ...s, db: "neondb" }, names).join(), /no es la esperada/);
      assert.match(prov.provisionBlockers({ ...s, isSuper: true }, names).join(), /superusuario/);
      assert.match(prov.provisionBlockers(await prov.inspectDatabase(admin, names), names).join(), /no es la esperada|propietario/);
    });

    await t.test("aplicación transaccional: un fallo no deja nada aplicado", async () => {
      await assert.rejects(prov.applyPlan(owner, [...plan(marker), "SELECT * FROM tabla_inexistente"], names));
      const s = await prov.inspectDatabase(owner, names);
      assert.ok(!s.appRoleExists && s.marker === "", "rol y marcador revertidos");
    });

    await t.test("aplicación: rol mínimo, marcador y login SCRAM; no se repite", async () => {
      await prov.applyPlan(owner, plan(marker), names);
      const fresh = await connect(ownerUrl);
      const s = await prov.inspectDatabase(fresh, names);
      assert.ok(s.appRoleExists && s.marker === marker);
      await assert.rejects(prov.applyPlan(fresh, plan(marker), names), /el rol de aplicación ya existe; la base ya tiene marcador/);
      const app = await connect(appUrl);
      const [row] = await app.$queryRawUnsafe<{ db: string; setting: string | null; comment: string | null }[]>(cfgMod.PET_MARKER_SQL);
      assert.deepEqual([row.db, row.setting, row.comment], [names.database, null, marker], "el rol de aplicación lee el marcador persistente (comentario)");
      assert.deepEqual(await app.$queryRawUnsafe(`SELECT current_user AS u`), [{ u: names.app }]);
      const wrong = await connect(urlFor(names.app, "incorrecta-" + sfx));
      await assert.rejects(wrong.$queryRawUnsafe("SELECT 1"), "la contraseña incorrecta no entra");
    });

    await t.test("todas las migraciones del repositorio aplican como propietario sin superusuario", () => {
      const env = { ...process.env };
      for (const k of Object.keys(env)) if (/^(DATABASE_URL|DIRECT_URL|PG)/.test(k)) delete env[k];
      const p = spawnSync("npx", ["prisma", "migrate", "deploy"], { env: { ...env, DATABASE_URL: ownerUrl }, encoding: "utf8", shell: process.platform === "win32" });
      assert.equal(p.status, 0, "migrate deploy");
      assert.ok(!(p.stdout + p.stderr).includes(ownerPw));
    });

    const env = { DATABASE_URL: appUrl, DIRECT_URL: ownerUrl, PET_DB_EXPECTED_NAME: names.database, PET_DB_MARKER: marker };
    const liveOk = async () => ({ ok: true, failures: [] as string[] });

    await t.test("verificación: identidad en vivo real; antes de finalizar, el historial es escribible y se detecta", async () => {
      const { verifyLiveIdentity } = await import("../pet/verify-preview-env.mjs");
      assert.deepEqual(await verifyLiveIdentity(env, ["DATABASE_URL", "DIRECT_URL"]), { ok: true, failures: [] });
      assert.equal((await verifyLiveIdentity({ ...env, PET_DB_MARKER: "smartnfc-pet-otro-00000000" }, ["DATABASE_URL", "DIRECT_URL"])).ok, false);
      const v = await prov.verifyProvisioned(env, { ...names, connect });
      const failed = v.checks.filter(c => !c.ok).map(c => c.name);
      assert.deepEqual(failed, ["rol de aplicación sin escritura en _prisma_migrations"]);
      const blocked = await prov.verifyProvisioned({ ...env, PET_DB_MARKER: "smartnfc-pet-otro-00000000" }, { ...names, connect });
      assert.equal(blocked.ok, false);
      assert.equal(blocked.checks.length, 1, "sin identidad no se consulta nada más");
    });

    await t.test("finalización: el rol de aplicación pierde acceso al historial; todas las comprobaciones pasan", async () => {
      assert.equal((await prov.finalizeProvisioned({ ...env, PET_DB_MARKER: "smartnfc-pet-otro-00000000" }, { app: names.app, connect })).ok, false);
      assert.equal((await prov.finalizeProvisioned(env, { app: names.app, connect })).ok, true);
      const v = await prov.verifyProvisioned(env, { ...names, connect });
      assert.ok(v.ok, JSON.stringify(v.checks.filter(c => !c.ok)));
      assert.ok(v.checks.length >= 11);
    });

    await t.test("el rol de aplicación no puede crear objetos, cambiar el marcador ni tocar el historial", async () => {
      const app = await connect(appUrl);
      await assert.rejects(app.$executeRawUnsafe(`CREATE TABLE intruso (id int)`));
      await assert.rejects(app.$executeRawUnsafe(`ALTER DATABASE "${names.database}" SET smartnfc.pet_env = 'otro'`));
      await assert.rejects(app.$executeRawUnsafe(`COMMENT ON DATABASE "${names.database}" IS 'smartnfc-pet-otro-00000000'`), "no puede reemplazar el marcador");
      await assert.rejects(app.$executeRawUnsafe(`DELETE FROM "_prisma_migrations"`));
      await assert.rejects(app.$executeRawUnsafe(`TRUNCATE "Pet"`));
      await assert.rejects(app.$executeRawUnsafe(`CREATE ROLE intruso_${sfx}`));
    });

    await t.test("semilla ficticia completa con el rol de aplicación (privilegios mínimos suficientes)", async () => {
      selectDisposableDatabase(appUrl, { requireNameIncludes: "pet_provision_disposable" });
      process.env.PET_ACTIVATION_PEPPER = randomBytes(32).toString("base64url");
      process.env.PET_ENABLED = "1";
      const db = (require("../../lib/prisma") as { prisma: PrismaClient }).prisma;
      const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
      const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
      const { seedFictitiousPetLab } = require("../pet/seed-data") as typeof import("../pet/seed-data");
      const sp = await import("../pet/seed-preview");
      // Ejecución única: dos reclamos simultáneos (bloqueo de transacción, válido con pooler) → exactamente uno.
      const claims = await Promise.all(["run-a", "run-b"].map(id => sp.claimPreviewSeed(db, id, repo.PET_SYSTEM_ACTOR)));
      assert.deepEqual(claims.map(c => c.ok).sort(), [false, true]);
      assert.match(claims.find(c => !c.ok)!.failures.join(), /semilla parcial detectada/);
      const winner = claims[0].ok ? "run-a" : "run-b";
      // Mientras no se complete, cualquier nuevo intento ve la semilla parcial y no siembra.
      assert.match((await sp.claimPreviewSeed(db, "run-c", repo.PET_SYSTEM_ACTOR)).failures.join(), /parcial/);
      const r = await seedFictitiousPetLab({ db, repo, bcrypt, header: "prueba" });
      await sp.completePreviewSeed(db, winner, repo.PET_SYSTEM_ACTOR);
      const again = await sp.claimPreviewSeed(db, "run-d", repo.PET_SYSTEM_ACTOR);
      assert.ok(!again.ok && /ya se completó/.test(again.failures.join()) && /datos preexistentes \(usuarios 3, empresas 3, mascotas 3, chapitas 9, lotes 1\)/.test(again.failures.join()), again.failures.join());
      const audit = await db.adminAuditLog.findMany({ where: { entityType: "PetPreviewSeed" }, select: { action: true, entityId: true, metadata: true } });
      assert.deepEqual(audit.map(a => [a.action, a.entityId]).sort(), [["PET_PREVIEW_SEED_COMPLETED", winner], ["PET_PREVIEW_SEED_STARTED", winner]]);
      assert.deepEqual(JSON.parse(audit.find(a => a.action.endsWith("COMPLETED"))!.metadata!), { users: 3, pets: 3, tags: 9, batches: 1 });
      // Bloqueos puros: datos preexistentes sin registro y semilla parcial con datos.
      const base = { users: 0, companies: 0, pets: 0, tags: 0, batches: 0, started: 0, completed: 0 };
      assert.deepEqual(sp.previewSeedBlockers(base), []);
      assert.match(sp.previewSeedBlockers({ ...base, batches: 1 }).join(), /datos preexistentes/);
      assert.equal(sp.previewSeedBlockers({ ...base, started: 1, users: 2 }).length, 2);
      assert.equal(r.accounts, 2);
      const users = await db.user.findMany({ select: { email: true, role: true } });
      assert.equal(users.length, 3);
      assert.ok(users.every(u => u.email.endsWith(".test")) && users.filter(u => u.role === "SUPERADMIN").length === 1);
      assert.equal(await db.pet.count(), 3);
      const batches = await db.petTagBatch.findMany({ select: { kind: true } });
      assert.ok(batches.length === 1 && batches[0].kind === "LAB");
      assert.equal(await db.petTag.count(), 9);
      const text = r.lines.join("\n");
      assert.ok(!logged.join("\n").includes(text.split("Contraseña: ")[1]?.split("\n")[0] ?? "§"), "contraseñas fuera de la consola");
      await db.$disconnect();
    });

    await t.test("seed-preview falla cerrado antes de cargar Prisma", async () => {
      const { seedPreview } = await import("../pet/seed-preview");
      assert.match((await seedPreview(join(tmp, "x.vars"), "C:/Users/new/smartnfc-pet-lab/cuentas.txt")).failures.join(), /fuera de los repositorios/);
      const exists = join(tmp, "ya.txt"); writeFileSync(exists, "x");
      assert.match((await seedPreview(join(tmp, "x.vars"), exists)).failures.join(), /ya existe/);
      assert.match((await seedPreview(join(tmp, "no-existe.vars"), join(tmp, "c.txt"))).failures.join(), /no se pudo leer/);
      const origin = "https://smartnfc-pet-lab-preview.vercel.app";
      const g = prov.generateConfig({ ownerUrl: prov.checkOwnerUrl(neon("pet_lab_owner"), host).url!, directHost: host, origin });
      const vf = join(tmp, "pet-preview.vars");
      writeFileSync(vf, Object.entries(g.vars).map(([k, v]) => `${k}=${v}`).join("\n"));
      const denied = await seedPreview(vf, join(tmp, "c.txt"), { live: async () => ({ ok: false, failures: ["DATABASE_URL: marcador de identidad ausente o distinto"] }) });
      assert.ok(!denied.ok && /marcador/.test(denied.failures.join()) && !existsSync(join(tmp, "c.txt")));
      // Base local (no Neon): el verificador estático la rechaza aunque la identidad en vivo coincida.
      const localVars = join(tmp, "local.vars");
      writeFileSync(localVars, Object.entries({ ...g.vars, DATABASE_URL: appUrl }).map(([k, v]) => `${k}=${v}`).join("\n"));
      assert.match((await seedPreview(localVars, join(tmp, "c.txt"), { live: liveOk })).failures.join(), /host distinto/);
    });

    await t.test("CLI: rechaza el archivo con comandos en lugar de la cadena, sin imprimir su contenido", () => {
      const f = join(tmp, "owner.url");
      writeFileSync(f, `$dir = "C:\\Users\\new\\pg16-portable\\pet-preview"\nGet-Clipboard | Set-Content x-${sfx}`);
      const r = spawnSync(process.execPath, ["scripts/pet/provision-preview.mjs", "inspect", "--owner-url", f, "--expect-host", host], { encoding: "utf8" });
      assert.equal(r.status, 1);
      assert.match(r.stderr, /cadena del propietario inválida/);
      assert.ok(!(r.stdout + r.stderr).includes(`x-${sfx}`));
      const g = spawnSync(process.execPath, ["scripts/pet/provision-preview.mjs", "apply", "--owner-url", f, "--expect-host", host], { encoding: "utf8" });
      assert.equal(g.status, 1, "apply sin confirmación ni archivo válido");
      void liveOk;
    });
  } finally {
    for (const c of clients) await c.$disconnect().catch(() => undefined);
    rmSync(tmp, { recursive: true, force: true });
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${names.database}" WITH (FORCE)`);
    await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${names.app}"`);
    await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${names.owner}"`);
    await admin.$disconnect();
  }
});
