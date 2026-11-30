import { checkDisposableDatabaseUrl } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PrismaClient } from "@prisma/client";

// Etapa 9.3, condiciones previas: (1) en Neon el marcador solo proviene del comentario persistente de la base, nunca de un
// parámetro de sesión; (2) el aprovisionamiento se recupera sin perder credenciales si la transacción se confirma pero
// falla la escritura o el renombrado local, y sin regenerarlas. PostgreSQL desechable local con el modelo de Neon.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 9.3: marcador persistente y recuperación del aprovisionamiento", { skip: !allowed }, async t => {
  const { PrismaClient: PC } = require("@prisma/client") as typeof import("@prisma/client");
  const admin = new PC({ datasources: { db: { url: raw! } } });
  const prov = await import("../pet/provision-preview.mjs");
  const cfg = require("../../lib/pet/preview-config.mjs") as typeof import("../../lib/pet/preview-config.mjs");
  const { checkPetDatabaseIdentity } = require("../../lib/pet/db-guard") as typeof import("../../lib/pet/db-guard");
  const clients: PrismaClient[] = [];
  const connect = (url: string) => { const c = new PC({ datasources: { db: { url } } }); clients.push(c); return c; };
  const scenarios: { owner: string; app: string; database: string }[] = [];
  const tmp = mkdtempSync(join(tmpdir(), "pet-recovery-"));

  // Escenario: propietario sin superusuario, dueño de una base vacía (como pet_lab_owner en Neon).
  const scenario = async () => {
    const sfx = randomUUID().replace(/-/g, "").slice(0, 8);
    const names = { owner: `pet_owner_r${sfx}`, app: `pet_app_r${sfx}`, database: `pet_recovery_disposable_${sfx}` };
    const ownerPw = randomBytes(24).toString("base64url");
    await admin.$executeRawUnsafe(`CREATE ROLE "${names.owner}" LOGIN CREATEROLE NOSUPERUSER PASSWORD '${ownerPw}'`);
    await admin.$executeRawUnsafe(`CREATE DATABASE "${names.database}" OWNER "${names.owner}"`);
    scenarios.push(names);
    const urlFor = (user: string, pw: string, extra = "") => { const u = new URL(raw!); u.username = user; u.password = pw; u.pathname = `/${names.database}`; u.search = extra; return u.toString(); };
    const ownerUrl = urlFor(names.owner, ownerPw);
    const inspect = async () => { const c = connect(ownerUrl); try { return await prov.inspectDatabase(c, names); } finally { await c.$disconnect(); } };
    const texts = (appPw: string, marker: string) => {
      const base = { DATABASE_URL: urlFor(names.app, appPw), PET_DB_EXPECTED_NAME: names.database, PET_DB_MARKER: marker };
      const ser = (v: Record<string, string>) => Object.entries(v).map(([k, x]) => `${k}=${x}`).join("\n") + "\n";
      return [ser(base), ser({ ...base, DIRECT_URL: ownerUrl })];
    };
    return { names, ownerUrl, urlFor, inspect, texts };
  };
  const newMarker = () => `smartnfc-pet-lab-${randomBytes(8).toString("hex")}`;
  const dir = (n: string) => { const d = join(tmp, n); mkdirSync(d); return d; };
  const files = (d: string) => prov.VAR_FILES.flatMap(f => [f, `${f}.pending`]).filter(f => existsSync(join(d, f))).sort();

  try {
    await t.test("marcador: en Neon solo el comentario persistente; un parámetro nunca lo sustituye", async () => {
      const neon = "ep-sweet-night-bc5vbw3l-pooler.c-16.us-east-1.aws.neon.tech";
      assert.equal(cfg.petMarkerFrom({ setting: "smartnfc-pet-sesion-12345678", comment: null }, neon), null);
      assert.equal(cfg.petMarkerFrom({ setting: "smartnfc-pet-sesion-12345678", comment: "smartnfc-pet-real-12345678" }, neon), "smartnfc-pet-real-12345678");
      assert.equal(cfg.petMarkerFrom({ setting: "smartnfc-pet-local-12345678", comment: null }, "127.0.0.1"), "smartnfc-pet-local-12345678", "laboratorio local sin cambios");

      // Base real: un cliente fija el parámetro en su propia sesión (conexión única) con el marcador esperado.
      const s = await scenario(), marker = newMarker();
      const forged = connect(s.urlFor(s.names.owner, new URL(s.ownerUrl).password, "?connection_limit=1"));
      await forged.$executeRawUnsafe(`SET smartnfc.pet_env = '${marker}'`);
      const [row] = await forged.$queryRawUnsafe<{ db: string; setting: string | null; comment: string | null }[]>(cfg.PET_MARKER_SQL);
      assert.deepEqual([row.setting, row.comment], [marker, null], "la sesión sí ve el parámetro falsificado");
      // Guarda real con expectativas de Neon (la URL se valida como texto; la consulta va a la conexión falsificada).
      const env = { DATABASE_URL: `postgresql://pet_lab_app@${neon}/${s.names.database}?sslmode=require`, PET_DB_EXPECTED_HOST: neon, PET_DB_EXPECTED_NAME: s.names.database, PET_DB_MARKER: marker };
      assert.deepEqual(await checkPetDatabaseIdentity(env, forged), { ok: false, reason: "marcador de identidad ausente o distinto" }, "Neon rechaza el parámetro de sesión");
      // Con el comentario persistente fijado por el dueño, se acepta aunque la sesión declare otro valor.
      await forged.$executeRawUnsafe(`COMMENT ON DATABASE "${s.names.database}" IS '${marker}'`);
      await forged.$executeRawUnsafe(`SET smartnfc.pet_env = 'smartnfc-pet-otro-00000000'`);
      assert.deepEqual(await checkPetDatabaseIdentity(env, forged), { ok: true });
      assert.equal((await checkPetDatabaseIdentity({ ...env, PET_DB_MARKER: "smartnfc-pet-otro-00000000" }, forged)).ok, false);
    });

    await t.test("commit confirmado y renombrado fallido: credenciales conservadas; recover completa sin regenerarlas", async () => {
      const s = await scenario(), d = dir("a"), appPw = randomBytes(24).toString("base64url"), marker = newMarker();
      const texts = s.texts(appPw, marker);
      const r = await prov.provisionApply({ client: connect(s.ownerUrl), out: d, texts, expect: s.names, inspectAfter: s.inspect,
        statements: prov.buildPlan({ ...s.names, marker, verifier: prov.scramVerifier(appPw) }), fsx: { rename: () => { throw new Error("disco"); } } });
      assert.deepEqual([r.ok, r.state], [false, "confirmado"]);
      assert.deepEqual(files(d), ["pet-preview-migrate.vars.pending", "pet-preview.vars.pending"]);
      assert.equal(readFileSync(join(d, "pet-preview-migrate.vars.pending"), "utf8"), texts[1], "contenido íntegro en disco");
      const st = await s.inspect();
      assert.ok(st.appRoleExists && st.marker === marker, "la base sí quedó aprovisionada");
      // Un segundo apply no regenera credenciales.
      assert.match((await prov.provisionApply({ client: connect(s.ownerUrl), out: d, texts: s.texts("otra", newMarker()), expect: s.names, inspectAfter: s.inspect, statements: [] })).failures.join(), /pendientes/);
      const rec = await prov.recoverProvision({ out: d, inspectOwner: () => s.inspect() });
      assert.deepEqual([rec.ok, rec.action], [true, "completado"]);
      assert.deepEqual(files(d), ["pet-preview-migrate.vars", "pet-preview.vars"]);
      assert.equal(readFileSync(join(d, "pet-preview.vars"), "utf8"), texts[0]);
      // Las credenciales recuperadas son las que entran: login real de la aplicación.
      const app = connect(s.urlFor(s.names.app, appPw));
      assert.deepEqual(await app.$queryRawUnsafe(`SELECT current_user AS u`), [{ u: s.names.app }]);

      // Pendientes con otra contraseña sobre una base ya aprovisionada: inconsistente, no se toca nada.
      const d2 = dir("a2");
      const t2 = s.texts("contrasena-distinta-" + randomBytes(6).toString("hex"), marker);
      writeFileSync(join(d2, "pet-preview.vars.pending"), t2[0]); writeFileSync(join(d2, "pet-preview-migrate.vars.pending"), t2[1]);
      const bad = await prov.recoverProvision({ out: d2, inspectOwner: () => s.inspect() });
      assert.deepEqual([bad.ok, bad.action], [false, "nada"]);
      assert.match(bad.failures.join(), /intervención manual/);
      assert.deepEqual(files(d2), ["pet-preview-migrate.vars.pending", "pet-preview.vars.pending"]);
    });

    await t.test("commit confirmado pero informado como error (conexión perdida): estado incierto; recover completa", async () => {
      const s = await scenario(), d = dir("b"), appPw = randomBytes(24).toString("base64url"), marker = newMarker();
      const real = connect(s.ownerUrl);
      const flaky = { $transaction: async (fn: never, o: never) => { await real.$transaction(fn, o); throw new Error("conexión perdida al confirmar"); } } as unknown as PrismaClient;
      const r = await prov.provisionApply({ client: flaky, out: d, texts: s.texts(appPw, marker), expect: s.names, inspectAfter: s.inspect,
        statements: prov.buildPlan({ ...s.names, marker, verifier: prov.scramVerifier(appPw) }) });
      assert.deepEqual([r.ok, r.state], [false, "incierto"]);
      assert.deepEqual(files(d), ["pet-preview-migrate.vars.pending", "pet-preview.vars.pending"], "no se borran credenciales de un rol que sí existe");
      const rec = await prov.recoverProvision({ out: d, inspectOwner: () => s.inspect() });
      assert.deepEqual([rec.ok, rec.action], [true, "completado"]);
    });

    await t.test("transacción revertida, escritura fallida y pendientes huérfanos: nada aplicado y nada perdido", async () => {
      const s = await scenario(), marker = newMarker(), appPw = randomBytes(24).toString("base64url");
      const statements = prov.buildPlan({ ...s.names, marker, verifier: prov.scramVerifier(appPw) });
      const d = dir("c");
      const r = await prov.provisionApply({ client: connect(s.ownerUrl), out: d, texts: s.texts(appPw, marker), expect: s.names, inspectAfter: s.inspect, statements: [...statements, "SELECT * FROM tabla_inexistente"] });
      assert.deepEqual([r.ok, r.state], [false, "sin cambios"]);
      assert.deepEqual(files(d), [], "revertida: pendientes eliminados");
      assert.equal(r.failures[1], "sentencia 9 (SELECT FROM) falló: P2010 · SQLSTATE 42P01 · relation \"tabla_inexistente\" does not exist", "diagnóstico sin datos sensibles");
      assert.equal(prov.pgErrorSummary({ meta: { code: "42501", message: `ERROR: x 'SCRAM-SHA-256$4096:abc$def:ghi' ${"postgresql"}://${"u"}:${"p"}@h/db` } }), "SQLSTATE 42501 · ERROR: x '…' <url>");
      let st = await s.inspect();
      assert.ok(!st.appRoleExists && !st.marker);
      // Fallo al escribir credenciales (directorio inexistente): la base no se toca.
      const w = await prov.provisionApply({ client: connect(s.ownerUrl), out: join(tmp, "no-existe"), texts: s.texts(appPw, marker), expect: s.names, inspectAfter: s.inspect, statements });
      assert.deepEqual([w.ok, w.state], [false, "sin cambios"]);
      st = await s.inspect();
      assert.ok(!st.appRoleExists && !st.marker);
      // Pendientes huérfanos con la base limpia: recover los descarta.
      const t3 = s.texts(appPw, marker);
      writeFileSync(join(d, "pet-preview.vars.pending"), t3[0]); writeFileSync(join(d, "pet-preview-migrate.vars.pending"), t3[1]);
      const rec = await prov.recoverProvision({ out: d, inspectOwner: () => s.inspect() });
      assert.deepEqual([rec.ok, rec.action], [true, "descartado"]);
      assert.deepEqual(files(d), []);
      assert.deepEqual((await prov.recoverProvision({ out: d, inspectOwner: () => s.inspect() })).failures, ["no hay archivos pendientes"]);
    });

    await t.test("latencia: tiempos solo en esta transacción; fallos de apertura y confirmación con código y fase, sin datos sensibles", async () => {
      assert.deepEqual(prov.PROVISION_TX_OPTIONS, { maxWait: 15_000, timeout: 60_000 });
      const s = await scenario(), marker = newMarker(), appPw = randomBytes(24).toString("base64url");
      const statements = prov.buildPlan({ ...s.names, marker, verifier: prov.scramVerifier(appPw) });
      const real = connect(s.ownerUrl);
      // Opciones efectivamente usadas y apertura lenta simulada (más que el maxWait por defecto de Prisma, 2 s).
      let seen: unknown = null;
      const slow = { $transaction: async (fn: never, o: never) => { seen = o; await new Promise(r => setTimeout(r, 2_300)); return real.$transaction(fn, o); } } as unknown as PrismaClient;
      const d0 = dir("lat-ok");
      const ok = await prov.provisionApply({ client: slow, out: d0, texts: s.texts(appPw, marker), expect: s.names, inspectAfter: s.inspect, statements });
      assert.deepEqual([ok.ok, ok.state], [true, "confirmado"], JSON.stringify(ok.failures));
      assert.deepEqual(seen, { maxWait: 15_000, timeout: 60_000 });

      // Apertura fallida (P2028): base limpia, pendientes eliminados, código y fase informados.
      const s2 = await scenario(), d1 = dir("lat-open");
      const p2028 = Object.assign(new Error("Transaction API error: Unable to start a transaction in the given time."), { code: "P2028", name: "PrismaClientKnownRequestError" });
      const openFail = { $transaction: async () => { throw p2028; } } as unknown as PrismaClient;
      const r1 = await prov.provisionApply({ client: openFail, out: d1, texts: s2.texts(appPw, marker), expect: s2.names, inspectAfter: s2.inspect, statements: prov.buildPlan({ ...s2.names, marker, verifier: prov.scramVerifier(appPw) }) });
      assert.deepEqual([r1.ok, r1.state, files(d1)], [false, "sin cambios", []]);
      assert.equal(r1.failures[1], "fase apertura de la transacción: P2028 · Transaction API error: Unable to start a transaction in the given time.");

      // Fallo al confirmar (la transacción real se revierte): fase de confirmación.
      const d2 = dir("lat-commit");
      const s3 = await scenario(), real3 = connect(s3.ownerUrl);
      const commitFail = { $transaction: (fn: (tx: unknown) => Promise<void>, o: never) => real3.$transaction(async tx => { await fn(tx); throw Object.assign(new Error("Transaction API error: Transaction already closed: commit failed."), { code: "P2028" }); }, o) } as unknown as PrismaClient;
      const r2 = await prov.provisionApply({ client: commitFail, out: d2, texts: s3.texts(appPw, marker), expect: s3.names, inspectAfter: s3.inspect, statements: prov.buildPlan({ ...s3.names, marker, verifier: prov.scramVerifier(appPw) }) });
      assert.equal(r2.ok, false);
      assert.ok(!(await s3.inspect()).appRoleExists, "confirmación fallida: base revertida");
      assert.match(r2.failures.join(" | "), /fase confirmación de la transacción: P2028 · Transaction API error: Transaction already closed: commit failed\./);

      // Redacción: nunca verificadores, marcadores, literales ni URL.
      const leak = prov.pgErrorSummary({ code: "P2010", meta: { code: "42501", message: `ERROR: x 'algo' SCRAM-SHA-256\$4096:a\$b:c ${marker} ${"postgresql"}://${"u"}:${"p"}@h/db` } });
      assert.equal(leak, "P2010 · SQLSTATE 42501 · ERROR: x '…' <verificador> <marcador> <url>");
      for (const r of [r1, r2]) assert.ok(!JSON.stringify(r).includes(appPw) && !JSON.stringify(r).includes(marker));
    });

    await t.test("contraseña original (método Neon): aplica en local, entra y nunca aparece en errores ni resultados", async () => {
      const s = await scenario(), d = dir("plain"), marker = newMarker(), appPw = randomBytes(32).toString("base64url");
      const ok = await prov.provisionApply({ client: connect(s.ownerUrl), out: d, texts: s.texts(appPw, marker), expect: s.names, inspectAfter: s.inspect,
        redact: [appPw], statements: prov.buildPlan({ ...s.names, marker, plaintext: appPw }) });
      assert.deepEqual([ok.ok, ok.state], [true, "confirmado"]);
      assert.ok(!JSON.stringify(ok).includes(appPw));
      const app = connect(s.urlFor(s.names.app, appPw));
      assert.deepEqual(await app.$queryRawUnsafe(`SELECT current_user AS u`), [{ u: s.names.app }]);
      // El servidor la guarda como SCRAM, nunca en claro (vista por el administrador local).
      const [h] = await admin.$queryRawUnsafe<{ scram: boolean; plain: boolean }[]>(`SELECT rolpassword LIKE 'SCRAM-SHA-256$%' AS scram, rolpassword = $1 AS plain FROM pg_authid WHERE rolname = $2`, appPw, s.names.app);
      assert.deepEqual(h, { scram: true, plain: false });

      // Fallo en CREATE ROLE con la contraseña original: diagnóstico y resultado sin ella.
      const s2 = await scenario(), d2 = dir("plain-fail");
      // PostgreSQL repite el valor en el mensaje (invalid input syntax … "<valor>"): la redacción explícita lo cubre.
      const bad = await prov.provisionApply({ client: connect(s2.ownerUrl), out: d2, texts: s2.texts(appPw, marker), expect: s2.names, inspectAfter: s2.inspect,
        redact: [appPw], statements: [...prov.buildPlan({ ...s2.names, marker, plaintext: appPw }), `SELECT ${"'"}${appPw}${"'"}::int`] });
      assert.deepEqual([bad.ok, bad.state], [false, "sin cambios"]);
      assert.match(bad.failures.join(), /sentencia 9 \(SELECT\) falló: P2010 · SQLSTATE 22P02/);
      assert.ok(!JSON.stringify(bad).includes(appPw) && !JSON.stringify(bad).includes(marker), JSON.stringify(bad));
      assert.ok(!(await s2.inspect()).appRoleExists);

      // Errores desconocidos de Prisma y del plano de control de Neon con la contraseña sin comillas: redactada.
      const cp = Object.assign(new Error(`Invalid invocation\nError in connector: ERROR: Received HTTP code 400 from control plane: {"error":"bad password ${appPw}","request_id":"r-1"}`), { name: "PrismaClientUnknownRequestError" });
      const sum = prov.pgErrorSummary(cp, [appPw]);
      assert.ok(!sum.includes(appPw) && sum.includes("<secreto>") && sum.includes("control plane"), sum);
      const unknown = prov.pgErrorSummary({ message: `fallo con ${appPw} y ${s.ownerUrl}` }, [appPw, s.ownerUrl]);
      assert.ok(!unknown.includes(appPw) && !unknown.includes(new URL(s.ownerUrl).password), unknown);
    });
  } finally {
    for (const c of clients) await c.$disconnect().catch(() => undefined);
    rmSync(tmp, { recursive: true, force: true });
    for (const n of scenarios) {
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${n.database}" WITH (FORCE)`);
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${n.app}"`);
      await admin.$executeRawUnsafe(`DROP ROLE IF EXISTS "${n.owner}"`);
    }
    await admin.$disconnect();
  }
});
