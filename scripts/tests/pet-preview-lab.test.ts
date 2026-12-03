import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import type { PrismaClient } from "@prisma/client";
import sharp from "sharp";

// Etapa 9.2: preparación técnica del Preview de laboratorio Pet. Fotos en la base (A1), buzón simulado (A2), origen
// de chapitas LAB (A3) y verificador previo al despliegue (A4). Solo PostgreSQL desechable; sin servicios externos.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 9.2: Preview de laboratorio", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  const sfx = randomUUID().slice(0, 8);
  const marker = `smartnfc-pet-preview-${sfx}`;
  const dbName = decodeURIComponent(new URL(raw!).pathname.slice(1)), host = new URL(raw!).hostname;
  const { PrismaClient: PC } = require("@prisma/client") as typeof import("@prisma/client");
  const admin = new PC();
  // El marcador de identidad se fija antes de que la aplicación abra conexiones (es un ajuste por base).
  await admin.$executeRawUnsafe(`ALTER DATABASE "${dbName}" SET smartnfc.pet_env = '${marker}'`);
  const previewEnv = { VERCEL_ENV: "preview", PET_ENABLED: "1", DATABASE_URL: raw, PET_DB_EXPECTED_HOST: host, PET_DB_EXPECTED_NAME: dbName, PET_DB_MARKER: marker };
  Object.assign(process.env, {
    PET_ACTIVATION_PEPPER: "pepper-solo-para-pruebas-locales-0123456789", PET_LAB_SIGNUP: "1",
    IP_HASH_SECRET: "secreto-ip-solo-para-pruebas-locales-0123456789", PET_TRUST_PROXY_HEADERS: "1",
  }, previewEnv);
  delete process.env.EMAIL_DELIVERY; delete process.env.RESEND_API_KEY; delete process.env.PET_LAB_TAG_ORIGIN;
  let session: { user: { id: string; companyId: string } } | null = null;
  let ip = "";
  const fresh = () => (ip = `192.0.2.${Math.floor(Math.random() * 250)}-${randomUUID().slice(0, 6)}`);
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": ip }) };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const cfg = require("../../lib/pet/preview-config.mjs") as typeof import("../../lib/pet/preview-config.mjs");
  const lab = require("../../lib/pet/preview-lab") as typeof import("../../lib/pet/preview-lab");
  const store = require("../../lib/pet/photo-store") as typeof import("../../lib/pet/photo-store");
  const photos = require("../../lib/pet/photos") as typeof import("../../lib/pet/photos");
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const outbox = require("../../lib/email/preview-outbox") as typeof import("../../lib/email/preview-outbox");
  const { sendEmail } = require("../../lib/email/send-email") as typeof import("../../lib/email/send-email");
  const sa = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");
  const act = require("../../app/activar-chapita/actions") as typeof import("../../app/activar-chapita/actions");
  const photoGet = require("../../app/api/pet/photo/[key]/route") as typeof import("../../app/api/pet/photo/[key]/route");
  const { petMaintenance } = require("../../lib/pet/maintenance") as typeof import("../../lib/pet/maintenance");
  const verifier = await import("../pet/verify-preview-env.mjs");
  const migrator = await import("../pet/migrate-preview.mjs");
  const React = require("react") as typeof import("react");
  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }
  const tmp = mkdtempSync(join(tmpdir(), "pet-preview-"));

  try {
    // ───────────── A4: verificador ─────────────
    const sec = () => randomBytes(32).toString("base64url");
    // Hosts ficticios: estas URL solo se validan como texto; nunca se abre una conexión con ellas.
    const neonHost = "ep-lab-123456-pooler.sa-east-1.aws.neon.tech", directHost = "ep-lab-123456.sa-east-1.aws.neon.tech";
    const pg = (user: string, h: string, q = "") => `postgresql://${user}@${h}/smartnfc_pet_lab${q}`;
    const origin = "https://smartnfc-pet-lab-git-feat-pet-v1-lab-equipo.vercel.app";
    const good = () => ({
      DATABASE_URL: `postgresql://pet_lab_app@${neonHost}/smartnfc_pet_lab?sslmode=require`, PET_ENABLED: "1",
      PET_DB_EXPECTED_HOST: neonHost, PET_DB_EXPECTED_NAME: "smartnfc_pet_lab", PET_DB_MARKER: "smartnfc-pet-preview-abc12345",
      NEXTAUTH_SECRET: sec(), PET_ACTIVATION_PEPPER: sec(), IP_HASH_SECRET: sec(), NEXTAUTH_URL: origin, NEXT_PUBLIC_APP_URL: origin,
      PET_LAB_TAG_ORIGIN: origin, PET_LAB_SIGNUP: "1", EMAIL_DELIVERY: "preview-outbox", PET_PHOTO_STORE: "db",
    } as Record<string, string>);
    const fails = (env: Record<string, string | undefined>, mode: "file" | "build" = "file", migrate = false) => cfg.verifyPreviewConfig(env, { mode, migrate }).failures.join(" | ");

    await t.test("A4: configuración completa aceptada; cada desviación insegura se rechaza", () => {
      assert.deepEqual(cfg.verifyPreviewConfig(good(), { mode: "file" }), { ok: true, failures: [] });
      assert.deepEqual(cfg.verifyPreviewConfig({ ...good(), VERCEL_ENV: "preview", VERCEL_URL: "x", VERCEL_OIDC_TOKEN: "x", PATH: "x" }, { mode: "build" }), { ok: true, failures: [] });
      const cases: [string, Record<string, string | undefined>, RegExp, ("file" | "build")?][] = [
        ["producción", { VERCEL_ENV: "production" }, /entorno no autorizado/],
        ["build sin VERCEL_ENV", { VERCEL_ENV: undefined }, /entorno no autorizado/, "build"],
        ["Pet apagado", { PET_ENABLED: "0" }, /PET_ENABLED/],
        ["base de otro nombre", { PET_DB_EXPECTED_NAME: "neondb", DATABASE_URL: `postgresql://pet_lab_app@${neonHost}/neondb` }, /PET_DB_EXPECTED_NAME|base distinta/],
        ["URL a otro host", { DATABASE_URL: pg("pet_lab_app", "ep-prod-999-pooler.sa-east-1.aws.neon.tech") }, /host distinto/],
        ["rol propietario en ejecución", { DATABASE_URL: `postgresql://neondb_owner@${neonHost}/smartnfc_pet_lab` }, /rol pet_lab_app/],
        ["host sin pooler", { PET_DB_EXPECTED_HOST: "ep-lab-123456.sa-east-1.aws.neon.tech" }, /pooled/],
        ["host fuera de Neon", { PET_DB_EXPECTED_HOST: "127.0.0.1" }, /pooled/],
        ["parámetro que redirige", { DATABASE_URL: `postgresql://pet_lab_app@${neonHost}/smartnfc_pet_lab?host=otro` }, /parámetro no permitido/],
        ["marcador ausente", { PET_DB_MARKER: undefined }, /PET_DB_MARKER/],
        ["Resend", { RESEND_API_KEY: "re_x" }, /prohibida: RESEND_API_KEY/],
        ["Blob", { BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_x" }, /prohibida: BLOB_READ_WRITE_TOKEN/],
        ["integración Neon compartida", { POSTGRES_URL: "integracion-compartida" }, /prohibida: POSTGRES_URL/],
        ["contactos reales", { PET_CONTACT_LINKS: "1" }, /prohibida: PET_CONTACT_LINKS/],
        ["proxy de confianza", { PET_TRUST_PROXY_HEADERS: "1" }, /prohibida: PET_TRUST_PROXY_HEADERS/],
        ["variable desconocida", { UV_PROVIDER_TOKEN: "x" }, /no autorizada: UV_PROVIDER_TOKEN/],
        ["credencial de proveedor en build", { STRIPE_SECRET_KEY: "x", VERCEL_ENV: "preview" }, /credencial no autorizada: STRIPE_SECRET_KEY/, "build"],
        ["DIRECT_URL en Vercel", { DIRECT_URL: pg("pet_lab_owner", directHost), VERCEL_ENV: "preview" }, /DIRECT_URL no debe cargarse/, "build"],
        ["secreto ausente", { NEXTAUTH_SECRET: undefined }, /secreto ausente: NEXTAUTH_SECRET/],
        ["secreto débil", { IP_HASH_SECRET: "a".repeat(40) }, /secreto débil: IP_HASH_SECRET/],
        ["secreto de ejemplo", { PET_ACTIVATION_PEPPER: "pepper-solo-para-pruebas-locales-0123456789" }, /secreto débil: PET_ACTIVATION_PEPPER/],
        ["secretos repetidos", { IP_HASH_SECRET: "__same__" }, /distintos entre sí/],
        ["origen comercial", { PET_LAB_TAG_ORIGIN: "https://www.smartnfc.cl", NEXTAUTH_URL: "https://www.smartnfc.cl", NEXT_PUBLIC_APP_URL: "https://www.smartnfc.cl" }, /dominio comercial/],
        ["subdominio comercial", { PET_LAB_TAG_ORIGIN: "https://pet.smartnfc.cl" }, /dominio comercial/],
        ["origen arbitrario", { PET_LAB_TAG_ORIGIN: "https://ejemplo.com" }, /\*\.vercel\.app/],
        ["origen http", { PET_LAB_TAG_ORIGIN: origin.replace("https", "http") }, /https/],
        ["origen con ruta", { PET_LAB_TAG_ORIGIN: origin + "/pet" }, /solo esquema y dominio/],
        ["origen distinto de la app", { PET_LAB_TAG_ORIGIN: "https://otro-proyecto.vercel.app" }, /no coincide/],
        ["correo real", { EMAIL_DELIVERY: "resend" }, /preview-outbox/],
        ["fotos sin base", { PET_PHOTO_STORE: undefined }, /PET_PHOTO_STORE/],
        ["fotos en disco", { PET_PHOTO_DIR: "/tmp/x" }, /prohibida: PET_PHOTO_DIR/],
        ["cupo excesivo", { PET_PHOTO_QUOTA_MB: "5000" }, /PET_PHOTO_QUOTA_MB/],
      ];
      for (const [name, patch, re, mode] of cases) {
        const env = { ...good(), ...patch };
        if (patch.IP_HASH_SECRET === "__same__") env.IP_HASH_SECRET = env.NEXTAUTH_SECRET;
        for (const [k, v] of Object.entries(patch)) if (v === undefined) delete env[k];
        assert.match(fails(env, mode), re, name);
      }
      // Migración: exige DIRECT_URL directa (sin pooler) con el rol propietario.
      assert.match(fails(good(), "file", true), /DIRECT_URL requerida/);
      assert.match(fails({ ...good(), DIRECT_URL: pg("pet_lab_app", directHost) }, "file", true), /rol pet_lab_owner/);
      assert.match(fails({ ...good(), DIRECT_URL: pg("pet_lab_owner", neonHost) }, "file", true), /DIRECT_URL: host distinto/);
      assert.equal(fails({ ...good(), DIRECT_URL: pg("pet_lab_owner", directHost) }, "file", true), "");
    });

    await t.test("A4: el script falla cerrado, sin imprimir valores, y no actúa en builds comerciales", () => {
      const run = (args: string[], env: Record<string, string> = {}) => spawnSync(process.execPath, ["scripts/pet/verify-preview-env.mjs", ...args], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", SystemRoot: process.env.SystemRoot ?? "", ...env } as unknown as NodeJS.ProcessEnv });
      const okEnv = good(), file = join(tmp, "ok.env"), bad = join(tmp, "bad.env");
      writeFileSync(file, Object.entries(okEnv).map(([k, v]) => `${k}="${v}"`).join("\n"));
      writeFileSync(bad, Object.entries({ ...okEnv, RESEND_API_KEY: "re_secreto_visible", PET_LAB_TAG_ORIGIN: "https://www.smartnfc.cl" }).map(([k, v]) => `${k}=${v}`).join("\n"));
      assert.equal(run(["--vars", file]).status, 0);
      const r = run(["--vars", bad]);
      assert.equal(r.status, 1);
      const out = r.stdout + r.stderr;
      assert.match(out, /RESEND_API_KEY/);
      assert.ok(![okEnv.NEXTAUTH_SECRET, okEnv.DATABASE_URL, "re_secreto_visible", okEnv.PET_DB_MARKER].some(v => out.includes(v)), "sin valores en la salida");
      assert.equal(run(["--vars", join(tmp, "no-existe.env")]).status, 1);
      assert.equal(run(["--build"]).status, 0, "build local: sin efecto");
      assert.equal(run(["--build"], { VERCEL: "1", VERCEL_ENV: "preview" }).status, 0, "build comercial (sin PET_ENABLED): sin efecto");
      assert.equal(run(["--build"], { VERCEL: "1", VERCEL_ENV: "production", PET_ENABLED: "1" }).status, 1, "Pet nunca en producción");
      assert.equal(run(["--build"], { VERCEL: "1", VERCEL_ENV: "preview", PET_ENABLED: "1" }).status, 1, "Preview Pet incompleto");
      assert.equal(run(["--build"], { ...okEnv, VERCEL: "1", VERCEL_ENV: "preview" }).status, 0);
    });

    await t.test("A4: identidad en vivo y migración solo tras verificar el destino", async () => {
      const live = (m: string, name = dbName) => verifier.verifyLiveIdentity({ DATABASE_URL: raw, PET_DB_EXPECTED_NAME: name, PET_DB_MARKER: m });
      assert.deepEqual(await live(marker), { ok: true, failures: [] });
      assert.match((await live("smartnfc-pet-otro-12345678")).failures.join(), /marcador/);
      assert.match((await live(marker, "otra_base")).failures.join(), /no coincide/);
      let ran = 0 as number;
      const stub = (() => { ran++; return { status: 0 }; }) as never;
      const badFile = join(tmp, "migra-mala.env");
      writeFileSync(badFile, Object.entries(good()).map(([k, v]) => `${k}=${v}`).join("\n"));
      const a = await migrator.migratePreview(badFile, { run: stub });
      assert.ok(!a.ok && /DIRECT_URL requerida/.test(a.failures.join()) && ran === 0, "sin DIRECT_URL no migra");
      const unreachable = join(tmp, "migra-inalcanzable.env");
      writeFileSync(unreachable, Object.entries({ ...good(), DIRECT_URL: pg("pet_lab_owner", directHost) }).map(([k, v]) => `${k}=${v}`).join("\n"));
      // Verificación en vivo simulada (sin red): destino no verificado → no migra; verificado → migra solo entonces.
      const fakeLive = (ok: boolean) => async () => ({ ok, failures: ok ? [] : ["DIRECT_URL: marcador de identidad ausente o distinto"] });
      const b = await migrator.migratePreview(unreachable, { run: stub, live: fakeLive(false) });
      assert.ok(!b.ok && /marcador/.test(b.failures.join()) && ran === 0, "destino no verificado: no migra");
      const d = await migrator.migratePreview(unreachable, { run: stub, live: fakeLive(true), dryRun: true });
      assert.ok(d.ok && !d.migrated && ran === 0, "simulación: verifica sin migrar");
      const e = await migrator.migratePreview(unreachable, { run: stub, live: fakeLive(true) });
      assert.ok(e.ok && e.migrated && Number(ran) === 1, "migra solo tras verificar");
    });

    // ───────────── A1: fotos en la base ─────────────
    const dbStore = new store.DbPhotoStore(previewEnv);
    const webp = (n: number) => sharp({ create: { width: 900, height: 900, channels: 3, background: { r: n % 255, g: 90, b: 40 } } }).webp({ quality: 80 }).toBuffer();

    await t.test("A1: selección del adaptador, nunca en producción ni fuera del Preview", () => {
      assert.ok(store.petPhotoStore({ ...previewEnv, PET_PHOTO_STORE: "db" }) instanceof store.DbPhotoStore);
      assert.equal(store.petPhotoStore({ ...previewEnv, PET_PHOTO_STORE: "db", VERCEL_ENV: "production" }), null);
      assert.equal(store.petPhotoStore({ PET_PHOTO_STORE: "db", PET_ENABLED: "1" }), null, "local sin Preview");
      assert.equal(store.petPhotoStore({ ...previewEnv, PET_PHOTO_STORE: "db", PET_ENABLED: "0" }), null);
      assert.equal(store.petPhotoStore({ ...previewEnv, PET_PHOTO_DIR: tmp }), null, "en Vercel nunca disco local");
    });

    await t.test("A1: operaciones, límites y cupo total; identidad verificada antes de operar", async () => {
      await admin.petPhotoObject.deleteMany({});
      const k = store.newPhotoKey(), img = await webp(1);
      await dbStore.put(k, img);
      assert.deepEqual(await dbStore.get(k), img);
      assert.deepEqual((await dbStore.list()).map(x => x.key), [k]);
      await assert.rejects(dbStore.put(k, img), "clave única");
      await assert.rejects(dbStore.put("../x.webp", img), /inválida/);
      assert.equal(await dbStore.get("../x.webp"), null);
      await assert.rejects(dbStore.put(store.newPhotoKey(), Buffer.alloc(store.PHOTO_OBJECT_MAX_BYTES + 1)), /supera el tamaño/);
      await dbStore.delete(k);
      assert.equal(await dbStore.get(k), null);
      // Cupo total: 1 MB y 6 cargas concurrentes de 250 KB → exactamente 4.
      const small = new store.DbPhotoStore({ ...previewEnv, PET_PHOTO_QUOTA_MB: "1" });
      const r = await Promise.allSettled(Array.from({ length: 6 }, () => small.put(store.newPhotoKey(), Buffer.alloc(250_000, 7))));
      assert.equal(r.filter(x => x.status === "fulfilled").length, 4, JSON.stringify(r.map(x => x.status)));
      assert.ok(r.filter(x => x.status === "rejected").every(x => /límite de almacenamiento/.test(String((x as PromiseRejectedResult).reason))));
      assert.deepEqual(await small.usage(), { bytes: 1_000_000, objects: 4, quotaBytes: 1024 * 1024 });
      await admin.petPhotoObject.deleteMany({});
      for (const env of [{ ...previewEnv, PET_DB_MARKER: "smartnfc-pet-ajeno-12345678" }, { ...previewEnv, PET_DB_EXPECTED_NAME: "otra" }, { ...previewEnv, VERCEL_ENV: "production" }]) {
        lab.resetPreviewLabCacheForTests();
        const s = new store.DbPhotoStore(env);
        await assert.rejects(s.put(store.newPhotoKey(), img), /no disponible/);
        await assert.rejects(s.list(), /no disponible/);
      }
      assert.equal(await admin.petPhotoObject.count(), 0, "nada escrito sin identidad verificada");
    });

    await t.test("A1: carga real, autorización, lectura pública, eliminación de cuenta y huérfanos", async () => {
      store.setPetPhotoStoreForTests(dbStore);
      const bcrypt = require("bcryptjs") as typeof import("bcryptjs");
      const mkTutor = async (k: string) => {
        const c = await db.company.create({ data: { name: `P ${k} ${sfx}`, accountKind: "PERSONAL" } });
        const u = await db.user.create({ data: { companyId: c.id, email: `pv-${k}-${sfx}@lab.test`, role: "COMPANY_OWNER", password: await bcrypt.hash("Clave-Preview-2026!", 4) } });
        return { userId: u.id, companyId: c.id };
      };
      const A = await mkTutor("a"), B = await mkTutor("b");
      const petA = await db.pet.create({ data: { companyId: A.companyId, ownerUserId: A.userId, name: "Lima", species: "Perro" } });
      const jpg = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 10, g: 140, b: 90 } } }).jpeg().toBuffer();
      const { photoUrl } = await photos.uploadPetPhoto(A, petA.id, jpg);
      const key = store.keyFromPhotoUrl(photoUrl)!;
      const row = await admin.petPhotoObject.findUniqueOrThrow({ where: { key } });
      assert.ok(row.size <= store.PHOTO_OBJECT_MAX_BYTES && (await sharp(Buffer.from(row.data)).metadata()).format === "webp", "WebP optimizado");
      await assert.rejects(photos.uploadPetPhoto(B, petA.id, jpg), /Mascota no encontrada/);
      assert.equal(await admin.petPhotoObject.count(), 1, "sin objetos huérfanos tras un rechazo");
      const get = () => photoGet.GET(new Request("http://localhost"), { params: Promise.resolve({ key }) });
      session = { user: { id: B.userId, companyId: B.companyId } }; assert.equal((await get()).status, 404);
      session = { user: { id: A.userId, companyId: A.companyId } }; assert.equal((await get()).status, 200);
      session = null;
      const orphan = store.newPhotoKey();
      await dbStore.put(orphan, await webp(2));
      const later = new Date(Date.now() + 2 * 3_600_000);
      assert.deepEqual(await photos.orphanPhotoKeys(later, db, dbStore), [orphan]);
      const diag = await petMaintenance({ now: later, store: dbStore });
      assert.ok(diag.mode === "diagnostico" && diag.orphanPhotosToPurge === 1);
      const del = require("../../lib/pet/account-deletion") as typeof import("../../lib/pet/account-deletion");
      await del.deletePetAccount(A, { password: "Clave-Preview-2026!", confirmation: "ELIMINAR" }, db, dbStore);
      assert.equal(await dbStore.get(key), null, "la eliminación de cuenta borra la foto");
      await dbStore.delete(orphan);
      store.setPetPhotoStoreForTests(null);
    });

    // ───────────── A2: buzón simulado ─────────────
    const Mail = (text: string) => React.createElement("p", null, text);
    await t.test("A2: entrega solo con buzón habilitado, base verificada, sin Resend y a destinatarios .test", async () => {
      lab.resetPreviewLabCacheForTests();
      process.env.EMAIL_DELIVERY = "preview-outbox";
      const before = await admin.labOutboxMessage.count();
      const ok = await sendEmail({ to: `Tutora-${sfx}@Lab.TEST`, subject: "Prueba", react: Mail("enlace #t=TOKEN-VISIBLE-SOLO-EN-BUZON") });
      assert.equal(ok.success, true);
      const msg = await admin.labOutboxMessage.findFirstOrThrow({ where: { recipient: `tutora-${sfx}@lab.test` } });
      assert.ok(Math.abs(+msg.expiresAt - +msg.createdAt - outbox.PREVIEW_OUTBOX_TTL_MIN * 60_000) < 10_000, "vence a los 60 minutos");
      assert.deepEqual(await sendEmail({ to: "persona@gmail.com", subject: "x", react: Mail("x") }), { success: false, error: "Solo se aceptan destinatarios ficticios .test." });
      process.env.RESEND_API_KEY = "re_no_debe_usarse";
      assert.deepEqual(await sendEmail({ to: `x-${sfx}@lab.test`, subject: "x", react: Mail("x") }), { success: false, error: "Buzón simulado no disponible." }, "nunca recurre a Resend");
      delete process.env.RESEND_API_KEY;
      for (const patch of [{ PET_DB_MARKER: "smartnfc-pet-ajeno-12345678" }, { VERCEL_ENV: "production" }, { VERCEL_ENV: undefined }]) {
        lab.resetPreviewLabCacheForTests();
        const saved = { ...process.env };
        for (const [k, v] of Object.entries(patch)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
        const r = await sendEmail({ to: `y-${sfx}@lab.test`, subject: "x", react: Mail("x") });
        process.env = saved;
        assert.deepEqual(r, { success: false, error: "Buzón simulado no disponible." }, JSON.stringify(patch));
      }
      lab.resetPreviewLabCacheForTests();
      assert.equal(await admin.labOutboxMessage.count(), before + 1, "solo el mensaje válido quedó guardado");
      assert.ok(!logged.join("\n").includes("TOKEN-VISIBLE-SOLO-EN-BUZON"));
    });

    await t.test("A2: registro real en Preview → enlace solo en el buzón; vencidos eliminados", async () => {
      const [tag] = await repo.createTagBatch({ label: `Preview ${sfx}`, quantity: 1 });
      const email = `registro-${sfx}@lab.test`;
      fresh(); assert.equal((await act.requestSignup(tag, { name: "Tutora", email }, { name: "Kiwi", species: "Gato", breed: "", age: "" }, true)).ok, true);
      const m = await admin.labOutboxMessage.findFirstOrThrow({ where: { recipient: email } });
      assert.match(m.html, /#t=[A-Za-z0-9_-]{43}/);
      assert.ok(!logged.join("\n").match(/#t=[A-Za-z0-9_-]{43}/), "sin tokens en logs");
      const expired = await admin.labOutboxMessage.create({ data: { recipient: `viejo-${sfx}@lab.test`, subject: "x", html: "x", expiresAt: new Date(Date.now() - 1000) } });
      assert.ok(!(await outbox.listPreviewOutbox()).some(x => x.id === expired.id), "los vencidos no se muestran");
      const diag = await petMaintenance({ store: null });
      assert.ok(diag.mode === "diagnostico" && diag.outboxMessagesToPurge >= 1);
      await sendEmail({ to: `otro-${sfx}@lab.test`, subject: "x", react: Mail("x") });
      assert.equal(await admin.labOutboxMessage.count({ where: { id: expired.id } }), 0, "cada entrega elimina los vencidos");
    });

    await t.test("A2: acciones del buzón solo para SUPERADMIN vigente", async () => {
      const mk = async (k: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | null) => {
        const c = await db.company.create({ data: { name: `B ${k} ${sfx}`, accountKind } });
        const u = await db.user.create({ data: { companyId: c.id, email: `buzon-${k}-${sfx}@lab.test`, role } });
        return { user: { id: u.id, companyId: c.id } };
      };
      const SA = await mk("sa", "SUPERADMIN", null), TUTOR = await mk("tutor", "COMPANY_OWNER", "PERSONAL");
      const m = await admin.labOutboxMessage.findFirstOrThrow({ where: { recipient: `registro-${sfx}@lab.test` } });
      for (const s of [null, TUTOR]) {
        session = s;
        assert.deepEqual(await sa.deletePreviewOutboxMessageAction(m.id), { ok: false, error: "Permisos insuficientes." });
        assert.deepEqual(await sa.purgeExpiredPreviewOutboxAction(), { ok: false, error: "Permisos insuficientes." });
      }
      assert.equal(await admin.labOutboxMessage.count({ where: { id: m.id } }), 1);
      session = SA;
      assert.deepEqual(await sa.deletePreviewOutboxMessageAction("../x"), { ok: false, error: "Solicitud inválida." });
      assert.deepEqual(await sa.deletePreviewOutboxMessageAction(m.id), { ok: true, deleted: 1 });
      assert.equal((await sa.purgeExpiredPreviewOutboxAction()).ok, true);
      const res = JSON.stringify(await sa.purgeExpiredPreviewOutboxAction());
      assert.ok(!res.includes("#t="), "las acciones nunca devuelven contenido");
      session = null;
    });

    // ───────────── A3: chapitas LAB ─────────────
    await t.test("A3: NDEF NTAG213 con longitudes reales", () => {
      // https:// se abrevia (código 0x04): carga = 1 + resto; registro = 4 + carga; TLV = 3 + registro.
      const u = `${origin}/pet/ZYTTCPDFJM724WFTDNK3836HTS7?s=nfc`;
      const rest = u.length - "https://".length;
      assert.equal(cfg.ndefUriTlvBytes(u), 3 + 4 + 1 + rest);
      assert.ok(cfg.ndefUriTlvBytes(u) <= cfg.NTAG213_USER_BYTES, `${cfg.ndefUriTlvBytes(u)} bytes`);
      assert.equal(cfg.ndefUriTlvBytes("https://www.smartnfc.cl/pet/ABC?s=nfc"), 3 + 4 + 1 + "smartnfc.cl/pet/ABC?s=nfc".length, "https://www. abreviado");
      assert.throws(() => inv.assertFitsNtag213([`https://${"a".repeat(140)}.vercel.app/pet/X`]), /no cabe en NTAG213/);
    });

    await t.test("A3: LAB usa el origen autorizado; comerciales intactos; orígenes inseguros rechazados", async () => {
      const batch = await repo.createTagBatchWithId({ label: `Origen ${sfx}`, quantity: 2 });
      const withEnv = async <T>(env: Record<string, string | undefined>, fn: () => Promise<T>) => {
        const saved = { ...process.env };
        for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
        try { return await fn(); } finally { process.env = saved; }
      };
      await withEnv({ PET_LAB_TAG_ORIGIN: undefined }, async () =>
        assert.rejects(inv.exportBatchPublic(batch.batchId), /Configura PET_LAB_TAG_ORIGIN/, "en Vercel sin origen LAB se rechaza"));
      await withEnv({ VERCEL_ENV: undefined, PET_LAB_TAG_ORIGIN: undefined }, async () => {
        assert.match((await inv.exportBatchPublic(batch.batchId)).csv, /https:\/\/www\.smartnfc\.cl\/pet\//, "laboratorio local: comportamiento anterior");
      });
      const pub = await withEnv({ PET_LAB_TAG_ORIGIN: origin, NEXT_PUBLIC_APP_URL: origin }, () => inv.exportBatchPublic(batch.batchId));
      assert.ok(pub.csv.includes(`${origin}/pet/${batch.codes[0].publicCode}?s=nfc`) && pub.csv.includes("?s=qr"));
      assert.ok(!pub.csv.includes("www.smartnfc.cl/pet/"));
      assert.ok(pub.csv.includes(inv.LAB_EXPORT_NOTICE) && /de 144 bytes \(NTAG213\)\. Piloto: no bloquear los chips contra escritura/.test(pub.csv) && pub.filename.includes("NO-VALIDO-LAB"));
      const tagId = (await db.petTag.findUniqueOrThrow({ where: { publicCode: batch.codes[0].publicCode } })).id;
      const png = await withEnv({ PET_LAB_TAG_ORIGIN: origin, NEXT_PUBLIC_APP_URL: origin }, () => inv.tagQrPng(tagId));
      const QRCode = require("qrcode") as typeof import("qrcode");
      const expectedQr = await QRCode.toBuffer(inv.tagUrl(batch.codes[0].publicCode, "qr", origin), { width: 600, margin: 2, errorCorrectionLevel: "M", color: { dark: "#1c1917", light: "#ffffff" } });
      const pngBuf = Buffer.from(png.dataUrl.split(",")[1], "base64");
      const top = await sharp(pngBuf).extract({ left: 0, top: 0, width: 600, height: 600 }).removeAlpha().raw().toBuffer();
      assert.ok(top.equals(await sharp(expectedQr).removeAlpha().raw().toBuffer()), "el QR del PNG codifica la URL LAB");
      assert.ok(png.filename.includes("NO-VALIDO-LAB"));
      for (const [bad, re] of [["https://www.smartnfc.cl", /dominio comercial/], ["https://ejemplo.com", /vercel\.app/], [origin.replace("https", "http"), /https/], ["https://otro.vercel.app", /no coincide/]] as const)
        await withEnv({ PET_LAB_TAG_ORIGIN: bad, NEXT_PUBLIC_APP_URL: origin }, async () => assert.rejects(inv.exportBatchPublic(batch.batchId), re, bad));
      await withEnv({ PET_LAB_TAG_ORIGIN: origin, NEXT_PUBLIC_APP_URL: origin, VERCEL_ENV: "production" }, async () =>
        assert.rejects(inv.exportBatchPublic(batch.batchId), /no se exportan en producción/));
      // Lote comercial (solo producción): siempre el dominio comercial, aunque exista un origen LAB.
      const com = await withEnv({ VERCEL_ENV: "production" }, () => repo.createTagBatchWithId({ label: `Comercial origen ${sfx}`, quantity: 1, kind: "COMMERCIAL" }));
      try {
        const c = await withEnv({ VERCEL_ENV: "production", PET_LAB_TAG_ORIGIN: origin, NEXT_PUBLIC_APP_URL: origin }, () => inv.exportBatchPublic(com.batchId));
        assert.ok(c.csv.includes(`https://www.smartnfc.cl/pet/${com.codes[0].publicCode}?s=nfc`) && !c.csv.includes(origin) && !c.csv.includes(inv.LAB_EXPORT_NOTICE));
      } finally {
        await admin.petTag.deleteMany({ where: { batchId: com.batchId } });
        await admin.petTagBatch.delete({ where: { id: com.batchId } });
      }
    });

    await t.test("sin secretos, tokens ni contenido de correos en registros", () => {
      const all = logged.join("\n");
      assert.ok(!/#t=[A-Za-z0-9_-]{43}/.test(all) && !all.includes("TOKEN-VISIBLE") && !all.includes(marker + "x"));
    });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    await admin.$executeRawUnsafe(`ALTER DATABASE "${dbName}" RESET smartnfc.pet_env`);
    await admin.$disconnect();
  }
});
