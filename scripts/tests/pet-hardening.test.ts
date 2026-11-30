import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

// Etapa 8.2: interruptor maestro (C2), resolver sin tablas Pet (C1), enfriamiento acotado (C3),
// separación LAB/COMMERCIAL (C4) y guarda de identidad de base. Solo PostgreSQL desechable en loopback.
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 8.2: riesgos críticos de SmartNFC Pet", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.IP_HASH_SECRET = "secreto-ip-solo-para-pruebas-locales-0123456789";
  process.env.PET_TRUST_PROXY_HEADERS = "1"; // simula un proxy de confianza que fija x-forwarded-for
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/headers"); require.cache[require.resolve("next/headers")]!.exports = { headers: async () => new Headers({ "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250)}-${randomUUID()}` }) };
  // Fuera de Next no hay ámbito de solicitud: connection() (que marca las páginas Pet como dinámicas) es un no-op aquí.
  { const ns = require("next/server"); require.cache[require.resolve("next/server")]!.exports = { ...ns, connection: async () => undefined }; }
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const flags = require("../../lib/pet/flags") as typeof import("../../lib/pet/flags");
  const guard = require("../../lib/pet/db-guard") as typeof import("../../lib/pet/db-guard");
  const ent = require("../../lib/entitlements") as typeof import("../../lib/entitlements");
  const activation = require("../../app/activar-chapita/actions") as typeof import("../../app/activar-chapita/actions");
  const panel = require("../../app/dashboard/mascotas/actions") as typeof import("../../app/dashboard/mascotas/actions");
  const sa = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");
  const scan = require("../../app/api/pet/scan/route") as typeof import("../../app/api/pet/scan/route");
  const sharp = (await import("sharp")).default;

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `H ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `h-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null);
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const tagRow = (publicCode: string) => db.petTag.findUniqueOrThrow({ where: { publicCode } });
  const wrong = (publicCode: string) => repo.checkClaimableCodes({ publicCode, activationCode: "W".repeat(16) });
  const expire = (publicCode: string) => db.petTag.update({ where: { publicCode }, data: { claimLockedUntil: new Date(Date.now() - 1000) } });
  const withEnv = async <T,>(patch: Record<string, string | undefined>, fn: () => Promise<T>) => {
    const prev = Object.fromEntries(Object.keys(patch).map(k => [k, process.env[k]]));
    for (const [k, v] of Object.entries(patch)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    try { return await fn(); } finally { for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  };
  const codes = await repo.createTagBatch({ label: `Endurecimiento ${sfx}`, quantity: 8 });

  await t.test("C3: periodo anómalo acotado sin prolongación; el comprador nunca queda bloqueado", async () => {
    const c = codes[0];
    const before = Date.now();
    for (let i = 0; i < repo.MAX_FAILED_CLAIMS; i++) await wrong(c.publicCode);
    let row = await tagRow(c.publicCode);
    assert.equal(row.claimLockCount, 1);
    assert.equal(row.failedClaims, 0, "el conteo se reinicia al iniciar el enfriamiento");
    const until = +row.claimLockedUntil!;
    assert.ok(until - before >= 15 * 60_000 - 5_000 && until - Date.now() <= 15 * 60_000, "primer enfriamiento: 15 minutos");
    assert.equal(await repo.checkClaimableCodes(c), true, "C3 (8.4): el código correcto se acepta aunque terceros hayan fallado");
    for (let i = 0; i < 25; i++) await wrong(c.publicCode);
    row = await tagRow(c.publicCode);
    assert.deepEqual([+row.claimLockedUntil!, row.claimLockCount, row.failedClaims], [until, 1, 0], "los intentos durante el enfriamiento no cuentan ni lo prolongan");
    await expire(c.publicCode); // equivale a que pasen los 15 minutos
    assert.equal(await repo.checkClaimableCodes(c), true, "recupera la activación sin Superadmin");
    const tutor = await mk("comprador", "COMPANY_OWNER", "PERSONAL");
    await repo.claimTag(tutor, { ...c, newPet: { name: "Recuperada", species: "Perro" } });
    assert.equal((await tagRow(c.publicCode)).status, "ACTIVE");
  });

  await t.test("C3: escalada acotada 15 → 30 → 60 → 60 minutos", async () => {
    const c = codes[1];
    const minutes: number[] = [];
    for (let cycle = 0; cycle < 4; cycle++) {
      const t0 = Date.now();
      for (let i = 0; i < repo.MAX_FAILED_CLAIMS; i++) await wrong(c.publicCode);
      minutes.push(Math.round((+(await tagRow(c.publicCode)).claimLockedUntil! - t0) / 60_000));
      await expire(c.publicCode);
    }
    assert.deepEqual(minutes, [15, 30, 60, 60]);
    assert.equal(await repo.checkClaimableCodes(c), true);
  });

  await t.test("C3: intentos concurrentes aplican un solo enfriamiento; el bloqueo permanente heredado ya no existe", async () => {
    const c = codes[2];
    await Promise.all(Array.from({ length: 30 }, () => wrong(c.publicCode)));
    const row = await tagRow(c.publicCode);
    assert.equal(row.claimLockCount, 1, "un único enfriamiento");
    assert.ok(row.claimLockedUntil! > new Date());
    const legacy = codes[3];
    await db.petTag.update({ where: { publicCode: legacy.publicCode }, data: { failedClaims: 10 } }); // estado del antiguo bloqueo permanente
    assert.equal(await repo.checkClaimableCodes(legacy), true);
  });

  await t.test("C3: el desbloqueo administrativo anticipado sigue disponible y auditado", async () => {
    as(SA);
    const row = await tagRow(codes[2].publicCode);
    const r = await sa.unlockLockedTag(row.id, "Comprador verificado por soporte");
    assert.equal(r.ok, true);
    const after = await tagRow(codes[2].publicCode);
    assert.deepEqual([after.claimLockedUntil, after.claimLockCount, after.failedClaims], [null, 0, 0]);
    assert.ok(await db.adminAuditLog.findFirst({ where: { entityId: row.id, action: "PET_TAG_UNLOCK" } }));
    as(null);
  });

  await t.test("C4: lotes LAB por defecto, PET-LAB y sin lotes comerciales fuera de producción", async () => {
    assert.equal(await db.petTagBatch.count({ where: { kind: "COMMERCIAL" } }), 0, "el laboratorio solo tiene lotes LAB");
    await assert.rejects(repo.createTagBatch({ label: "Comercial indebido", quantity: 1, kind: "COMMERCIAL" }), /solo pueden generarse en producción/);
    as(SA);
    const r = await sa.createBatch({ label: "Comercial indebido", quantity: 1, kind: "COMMERCIAL" });
    assert.deepEqual(r, { ok: false, error: "Los lotes comerciales solo pueden generarse en producción." });
    const labBatch = await sa.createBatch({ label: `Lab ${sfx}`, quantity: 1 });
    assert.equal(labBatch.ok, true);
    if (labBatch.ok) { assert.match(labBatch.ref, /^PET-LAB-\d{8}-[A-Z0-9]{6}$/); assert.match(labBatch.privateCsv, /NO VÁLIDO PARA COMERCIALIZACIÓN/); }
    as(null);
    assert.equal(await db.petTagBatch.count({ where: { label: "Comercial indebido" } }), 0);
  });

  await t.test("C4: en producción las chapitas LAB no se activan y los lotes comerciales sí; marcas por tipo", async () => {
    const lab = codes[4];
    const labBatchId = (await tagRow(lab.publicCode)).batchId!;
    let comBatchId = "";
    try {
      await withEnv({ VERCEL_ENV: "production" }, async () => {
        assert.equal(await repo.checkClaimableCodes(lab), false, "LAB no activable en producción");
        const tutor = await mk("prod", "COMPANY_OWNER", "PERSONAL");
        await assert.rejects(repo.claimTag(tutor, { ...lab, newPet: { name: "No", species: "Gato" } }), /Código de chapita inválido/);
        const com = await repo.createTagBatchWithId({ label: `Comercial ${sfx}`, quantity: 2, kind: "COMMERCIAL" });
        comBatchId = com.batchId;
        assert.equal(await repo.checkClaimableCodes(com.codes[0]), true, "COMMERCIAL activable en producción");
        const pub = await inv.exportBatchPublic(com.batchId);
        assert.match(pub.ref, /^PET-COM-/);
        assert.ok(!pub.csv.includes(inv.LAB_EXPORT_NOTICE) && !pub.filename.includes("NO-VALIDO-LAB"));
        assert.ok(!/localhost|127\.0\.0\.1/.test(pub.csv));
        const tagId = (await tagRow(com.codes[0].publicCode)).id;
        const png = await inv.tagQrPng(tagId);
        assert.ok(!png.filename.includes("NO-VALIDO-LAB"));
        const band = await sharp(Buffer.from(png.dataUrl.split(",")[1], "base64")).extract({ left: 0, top: 602, width: 600, height: 8 }).removeAlpha().raw().toBuffer();
        assert.ok(band.every(v => v > 240), "sin franja roja en lotes comerciales");
      });
      assert.equal(await repo.checkClaimableCodes(lab), true, "fuera de producción la chapita LAB sigue activable en el laboratorio");
      const labExport = await inv.exportBatchPublic(labBatchId);
      assert.match(labExport.ref, /^PET-LAB-/);
      assert.ok(labExport.csv.includes(inv.LAB_EXPORT_NOTICE) && labExport.filename.includes("NO-VALIDO-LAB"));
      const labPng = await inv.tagQrPng((await tagRow(lab.publicCode)).id);
      const labBand = await sharp(Buffer.from(labPng.dataUrl.split(",")[1], "base64")).extract({ left: 0, top: 602, width: 600, height: 8 }).removeAlpha().raw().toBuffer();
      assert.ok(labBand[0] > 150 && labBand[1] < 60, "franja roja de laboratorio");
    } finally {
      // El lote comercial de prueba (sin activar) no debe quedar en la base del laboratorio.
      if (comBatchId) { await db.petTag.deleteMany({ where: { batchId: comBatchId, status: "UNASSIGNED" } }); await db.petTagBatch.delete({ where: { id: comBatchId } }); }
    }
  });

  await t.test("C2 + C1: Pet apagado bloquea páginas, API y acciones; el resolver no toca tablas Pet", async () => {
    const tutor = await mk("apagado", "COMPANY_OWNER", "PERSONAL");
    await repo.claimTag(tutor, { ...codes[5], newPet: { name: "Activa", species: "Perro" } });
    const org = await mk("empresa", "COMPANY_OWNER", "ORGANIZATION");
    await db.companyProductLicense.create({ data: { companyId: org.companyId, product: "EMPRESAS", planCode: "EMPRESAS_PROFILE", status: "ACTIVE", startsAt: new Date(Date.now() - 86_400_000) } });
    const orgOn = await ent.getCompanyEntitlements(org.companyId);
    assert.ok(await ent.hasCapability(tutor.companyId, "PET_PROFILES"), "habilitado: el tutor tiene PET_PROFILES");

    await withEnv({ PET_ENABLED: undefined }, async () => {
      await assert.rejects(flags.requirePetPage(), (e: { digest?: string }) => String(e?.digest).includes("404"));
      for (const page of ["app/pet/[code]/page.tsx", "app/activar-chapita/page.tsx", "app/dashboard/mascotas/page.tsx", "app/superadmin/mascotas/page.tsx"])
        assert.match(readFileSync(page, "utf8"), /export default async function \w+\([^\n]*\{\r?\n {2}await requirePetPage\(\);/, `${page}: la puerta es la primera instrucción`);
      const UNAV = { ok: false, error: flags.PET_UNAVAILABLE };
      as(tutor);
      assert.deepEqual(await activation.checkCodes(codes[6]), UNAV);
      assert.deepEqual(await activation.activateForCurrentUser(codes[6], { newPet: { name: "x", species: "Perro", breed: "", age: "" } }), UNAV);
      assert.deepEqual(await activation.requestSignup(codes[6], { name: "x", email: "x@lab.test", password: "Clave-Laboratorio-2026" }, { name: "x", species: "Perro", breed: "", age: "" }, true), UNAV);
      assert.deepEqual(await activation.confirmSignup("x"), UNAV);
      assert.deepEqual(await panel.savePet("cualquiera", { name: "x" } as never), UNAV);
      assert.deepEqual(await panel.claimTag(codes[6], { newPet: { name: "x", species: "Perro" } } as never), UNAV);
      assert.deepEqual(await panel.createPet({ name: "x", species: "Perro" } as never), UNAV);
      as(SA);
      for (const call of [() => sa.createBatch({ label: "x lote", quantity: 1 }), () => sa.findTags({}), () => sa.exportBatch("abc"), () => sa.downloadTagQr("abc"),
        () => sa.retireTag("abc", "motivo válido"), () => sa.unlockLockedTag("abc", "motivo válido"), () => sa.refreshOverview()]) assert.deepEqual(await call(), UNAV);
      as(tutor);
      assert.deepEqual(await sa.findTags({}), { ok: false, error: "Permisos insuficientes." }, "el rol se valida antes que el interruptor");
      as(null);
      const scansBefore = await db.petScan.count();
      const res = await scan.POST(new Request("http://lab.test/api/pet/scan", { method: "POST", body: JSON.stringify({ code: codes[5].publicCode, s: "qr" }) }));
      assert.equal(res.status, 404);
      assert.equal(await db.petScan.count(), scansBefore);
      assert.equal((await tagRow(codes[6].publicCode)).status, "UNASSIGNED", "ninguna acción operó");

      // Cliente que falla ante cualquier modelo Pet: el resolver no debe tocarlos.
      const noPet = new Proxy(db, { get: (target, prop) => { if (typeof prop === "string" && /^pet[A-Z]?/.test(prop)) throw new Error(`consulta Pet con Pet apagado: ${prop}`); return Reflect.get(target, prop); } });
      const tutorOff = await ent.getCompanyEntitlements(tutor.companyId, noPet as never);
      assert.ok(!tutorOff.capabilities.includes("PET_PROFILES"));
      assert.equal(tutorOff.limits.MAX_PETS, 0);
      const orgOff = await ent.getCompanyEntitlements(org.companyId, noPet as never);
      assert.deepEqual(orgOff.capabilities.sort(), orgOn.capabilities.sort(), "los demás productos no cambian");
      assert.deepEqual(orgOff.limits, orgOn.limits);
    });
    assert.ok(await ent.hasCapability(tutor.companyId, "PET_PROFILES"), "al rehabilitar se recupera el mismo derecho");
  });

  await t.test("Preview: la guarda verifica host, base y marcador en la base conectada", async () => {
    const url = new URL(raw!);
    const database = decodeURIComponent(url.pathname.slice(1));
    const marker = `smartnfc-pet-lab-${sfx}`;
    await db.$executeRawUnsafe(`ALTER DATABASE "${database.replace(/"/g, "")}" SET smartnfc.pet_env = '${marker}'`);
    const fresh = new PrismaClient({ datasources: { db: { url: raw } } }); // el ajuste de base aplica a sesiones nuevas
    try {
      const env = { DATABASE_URL: raw, PET_DB_EXPECTED_HOST: url.hostname, PET_DB_EXPECTED_NAME: database, PET_DB_MARKER: marker };
      assert.deepEqual(await guard.checkPetDatabaseIdentity(env, fresh), { ok: true });
      assert.equal((await guard.checkPetDatabaseIdentity({ ...env, PET_DB_MARKER: "smartnfc-pet-otro-marcador" }, fresh)).ok, false);
      assert.equal((await guard.checkPetDatabaseIdentity({ ...env, PET_DB_EXPECTED_NAME: "block2_disposable_local" }, fresh)).ok, false);
      assert.equal((await guard.checkPetDatabaseIdentity({ ...env, PET_DB_EXPECTED_HOST: "localhost" }, fresh)).ok, false, "host exacto, sin alias");
    } finally {
      await fresh.$disconnect();
      await db.$executeRawUnsafe(`ALTER DATABASE "${database.replace(/"/g, "")}" RESET smartnfc.pet_env`);
    }
  });
});
