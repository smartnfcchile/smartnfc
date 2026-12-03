import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";

// Etapa 8.3: reemisión de códigos privados LAB, CSV sin fórmulas y mantenimiento protegido.
// Solo PostgreSQL desechable en loopback cuyo nombre incluya "pet_disposable".
const raw = process.env.PET_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "pet_disposable" }).ok;

test("Etapa 8.3: reemisión, CSV y mantenimiento", { skip: !allowed }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "pet_disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const maint = require("../../lib/pet/maintenance") as typeof import("../../lib/pet/maintenance");
  const sa = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");

  const logged: string[] = [];
  for (const k of ["log", "error", "warn", "info"] as const) { const orig = console[k]; console[k] = (...a: unknown[]) => { logged.push(a.map(String).join(" ")); orig(...a); }; }
  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Ops ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `ops-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const ok = <T extends { ok: boolean }>(r: T) => { assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); return r as Extract<T, { ok: true }>; };
  const rowsOf = (csv: string) => csv.replace(/^﻿/, "").trim().split("\r\n").filter(l => !l.startsWith("#")).slice(1).map(l => l.split(","));
  const newBatch = async (quantity: number, label = `Reemisión ${sfx}`) => {
    as(SA);
    const r = ok(await sa.createBatch({ label, quantity }));
    return { batchId: r.batchId, ref: r.ref, codes: rowsOf(r.privateCsv).map(x => ({ publicCode: x[2], activationCode: x[3] })) };
  };
  const tagsOf = (batchId: string) => db.petTag.findMany({ where: { batchId }, orderBy: { publicCode: "asc" } });
  const allPrivate: string[] = [];

  await t.test("reemisión: solo SUPERADMIN, motivo obligatorio y solo lotes LAB", async () => {
    const b = await newBatch(2);
    for (const who of [null, OWNER]) { as(who); assert.deepEqual(await sa.reissueBatch(b.batchId, "motivo suficiente"), { ok: false, error: "Permisos insuficientes." }); }
    as(SA);
    assert.match((await sa.reissueBatch(b.batchId, "no") as { error: string }).error, /motivo/);
    assert.equal((await sa.reissueBatch("x'; DROP", "motivo suficiente")).ok, false);
    assert.equal((await sa.reissueBatch("noexiste", "motivo suficiente") as { error: string }).error, "Lote no encontrado.");
    const prev = process.env.VERCEL_ENV;
    process.env.VERCEL_ENV = "production";
    const com = await repo.createTagBatchWithId({ label: `Comercial ${sfx}`, quantity: 1, kind: "COMMERCIAL" });
    if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev;
    try {
      assert.match((await sa.reissueBatch(com.batchId, "motivo suficiente") as { error: string }).error, /laboratorio/);
    } finally {
      await db.petTag.deleteMany({ where: { batchId: com.batchId } }); await db.petTagBatch.delete({ where: { id: com.batchId } });
    }
    const unchanged = await tagsOf(b.batchId);
    assert.ok(unchanged.every(tg => b.codes.some(c => c.publicCode === tg.publicCode)));
    assert.equal(await repo.checkClaimableCodes(b.codes[0]), true, "los intentos rechazados no alteran los códigos");
  });

  await t.test("reemisión: invalida los anteriores, conserva públicos y no toca activadas ni retiradas", async () => {
    const b = await newBatch(5);
    b.codes.forEach(c => allPrivate.push(c.activationCode));
    const tutor = await mk("tutor", "COMPANY_OWNER", "PERSONAL");
    await repo.claimTag(tutor, { ...b.codes[0], newPet: { name: "Activa", species: "Perro" } });
    as(SA);
    const retiredId = (await db.petTag.findUniqueOrThrow({ where: { publicCode: b.codes[1].publicCode } })).id;
    ok(await sa.retireTag(retiredId, "Defecto de grabado"));
    const before = await tagsOf(b.batchId);

    const r = ok(await sa.reissueBatch(b.batchId, "Descarga del archivo privado fallida"));
    assert.equal(r.count, 3);
    assert.match(r.filename, /^PET-LAB-\d{8}-[A-Z0-9]{6}-codigos-PRIVADOS-REEMISION-NO-VALIDO-LAB\.csv$/);
    assert.ok(r.privateCsv.includes(inv.LAB_EXPORT_NOTICE) && r.privateCsv.includes("REEMISIÓN"));
    const fresh = rowsOf(r.privateCsv).map(x => ({ publicCode: x[2], activationCode: x[3] }));
    fresh.forEach(c => allPrivate.push(c.activationCode));
    assert.deepEqual(fresh.map(c => c.publicCode).sort(), b.codes.slice(2).map(c => c.publicCode).sort(), "solo las chapitas sin activar");
    for (const c of b.codes.slice(2)) assert.equal(await repo.checkClaimableCodes(c), false, "código anterior invalidado");
    for (const c of fresh) {
      assert.ok(!b.codes.some(o => o.activationCode === c.activationCode), "código nuevo distinto");
      assert.equal(await repo.checkClaimableCodes(c), true, "código nuevo válido");
    }
    const after = await tagsOf(b.batchId);
    assert.deepEqual(after.map(x => x.publicCode), before.map(x => x.publicCode), "códigos públicos (y QR) intactos");
    const pick = (x: typeof after[number]) => [x.status, x.activationCodeHash, x.petId, x.companyId, x.activatedAt?.toISOString()];
    for (const pc of [b.codes[0].publicCode, b.codes[1].publicCode])
      assert.deepEqual(pick(after.find(x => x.publicCode === pc)!), pick(before.find(x => x.publicCode === pc)!), "activada y retirada sin cambios");
    const dbJson = JSON.stringify(after);
    assert.ok(fresh.every(c => !dbJson.includes(c.activationCode)), "la base solo guarda HMAC");
    const log = await db.adminAuditLog.findFirstOrThrow({ where: { entityId: b.batchId, action: "PET_BATCH_REISSUE" } });
    assert.equal(log.actorUserId, SA.userId);
    const meta = JSON.parse(log.metadata!);
    assert.deepEqual([meta.reissued, meta.reason], [3, "Descarga del archivo privado fallida"]);
    assert.ok(allPrivate.every(c => !log.metadata!.includes(c)), "la auditoría no contiene códigos");
    // El comprador activa con el código reemitido.
    await repo.claimTag(await mk("comprador", "COMPANY_OWNER", "PERSONAL"), { ...fresh[0], newPet: { name: "Reemitida", species: "Gato" } });
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: fresh[0].publicCode } })).status, "ACTIVE");
  });

  await t.test("concurrencia: reemisión simultánea rechazada sin cambios", async () => {
    const b = await newBatch(2);
    as(SA);
    const hashes = (await tagsOf(b.batchId)).map(x => x.activationCodeHash);
    // Otra transacción mantiene el lote bloqueado (como una reemisión en curso).
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "PetTagBatch" WHERE id = ${b.batchId} FOR UPDATE`;
      assert.deepEqual(await sa.reissueBatch(b.batchId, "Reemisión simultánea"), { ok: false, error: "Ya hay una reemisión en curso para este lote. Espera y vuelve a intentarlo." });
    }, { timeout: 20_000 });
    assert.deepEqual((await tagsOf(b.batchId)).map(x => x.activationCodeHash), hashes, "nada cambió");
    const both = await Promise.all([sa.reissueBatch(b.batchId, "Carrera A de reemisión"), sa.reissueBatch(b.batchId, "Carrera B de reemisión")]);
    const winners = both.filter(r => r.ok) as Extract<(typeof both)[number], { ok: true }>[];
    assert.ok(winners.length >= 1);
    // Solo los códigos de la última reemisión confirmada son válidos.
    const valid = (await Promise.all(winners.flatMap(w => rowsOf(w.privateCsv).map(x => repo.checkClaimableCodes({ publicCode: x[2], activationCode: x[3] }))))).filter(Boolean).length;
    assert.equal(valid, 2, "exactamente un juego vigente");
    for (const r of both) if (!r.ok) assert.match(r.error, /reemisión en curso/);
  });

  await t.test("concurrencia: activación y reemisión nunca dejan una chapita activada en el archivo nuevo", async () => {
    as(SA);
    for (let i = 0; i < 6; i++) {
      const b = await newBatch(1, `Carrera ${i} ${sfx}`);
      const tutor = await mk(`carrera${i}`, "COMPANY_OWNER", "PERSONAL");
      const [claim, re] = await Promise.allSettled([repo.claimTag(tutor, { ...b.codes[0], newPet: { name: "Carrera", species: "Perro" } }), sa.reissueBatch(b.batchId, "Carrera con activación")]);
      const tag = await db.petTag.findUniqueOrThrow({ where: { publicCode: b.codes[0].publicCode } });
      const reissued = re.status === "fulfilled" && re.value.ok ? rowsOf(re.value.privateCsv) : [];
      if (claim.status === "fulfilled") {
        assert.equal(tag.status, "ACTIVE");
        assert.equal(reissued.length, 0, "una chapita activada no se reemite");
        assert.match((re.status === "fulfilled" && !re.value.ok) ? re.value.error : "", /sin activar/);
      } else {
        assert.equal(tag.status, "UNASSIGNED");
        assert.equal(reissued.length, 1);
        assert.equal(await repo.checkClaimableCodes({ publicCode: reissued[0][2], activationCode: reissued[0][3] }), true);
        assert.equal(await repo.checkClaimableCodes(b.codes[0]), false);
      }
    }
  });

  await t.test("CSV: sin inyección de fórmulas", async () => {
    for (const [v, want] of [["=1+1", "'=1+1"], ["+57", "'+57"], ["-2", "'-2"], ["@SUM(A1)", "'@SUM(A1)"], ["\tx", "'\tx"], ["normal", "normal"], ["a,b", '"a,b"'], ['=HYPERLINK("x")', `"'=HYPERLINK(""x"")"`]] as const)
      assert.equal(inv.csvCell(v), want, v);
    const b = await newBatch(1, '=HYPERLINK("http://example.test")');
    const pub = ok(await sa.exportBatch(b.batchId));
    assert.ok(!/(^|,)[=+\-@]/m.test(pub.csv.split("\r\n").filter(l => !l.startsWith("#")).join("\n")), "ninguna celda empieza con fórmula");
    assert.ok(pub.csv.includes(`"'=HYPERLINK(""http://example.test"")"`));
  });

  await t.test("mantenimiento: diagnóstico sin cambios, identidad exigida, purga idempotente y aislada", async () => {
    const b = await newBatch(1, `Lecturas ${sfx}`);
    const tutor = await mk("lecturas", "COMPANY_OWNER", "PERSONAL");
    const { tagId, petId } = await repo.claimTag(tutor, { ...b.codes[0], newPet: { name: "Lectora", species: "Perro" } });
    const day = 86_400_000, now = Date.now();
    const old = await db.petScan.create({ data: { tagId, petId, companyId: tutor.companyId, source: "QR_MARKED", createdAt: new Date(now - 100 * day) } });
    const recent = await db.petScan.create({ data: { tagId, petId, companyId: tutor.companyId, source: "NFC_MARKED", createdAt: new Date(now - 10 * day) } });
    await db.petScanDaily.create({ data: { petId, companyId: tutor.companyId, day: new Date(now - 100 * day), count: 7 } });
    const key = `mant-${sfx}`;
    const lim = (action: string, ageH: number) => db.publicRateLimit.create({ data: { keyHash: key, action, windowStart: new Date(now - ageH * 3_600_000), count: 1 } });
    const petOld = await lim("PET_VIEW", 48), petRecent = await lim("PET_VIEW", 1), localOld = await lim("LOCAL_VIEW", 48);
    const snapshot = async () => [await db.petScan.count(), await db.petScanDaily.count(), await db.publicRateLimit.count()];

    const before = await snapshot();
    const diag = await maint.petMaintenance();
    assert.equal(diag.mode, "diagnostico");
    if (diag.mode !== "diagnostico") return;
    assert.ok(diag.scansToPurge >= 1 && diag.limitersToPurge >= 1);
    assert.deepEqual(await snapshot(), before, "el diagnóstico no modifica nada");

    await assert.rejects(maint.petMaintenance({ apply: true, env: { DATABASE_URL: raw } }), /no verificada.*No se modificó nada/);
    assert.deepEqual(await snapshot(), before, "sin identidad no escribe");

    const url = new URL(raw!), database = decodeURIComponent(url.pathname.slice(1)), marker = `smartnfc-pet-mant-${sfx}`;
    await db.$executeRawUnsafe(`ALTER DATABASE "${database.replace(/"/g, "")}" SET smartnfc.pet_env = '${marker}'`);
    const fresh = new PrismaClient({ datasources: { db: { url: raw } } });
    try {
      const env = { DATABASE_URL: raw, PET_DB_EXPECTED_HOST: url.hostname, PET_DB_EXPECTED_NAME: database, PET_DB_MARKER: marker };
      const first = await maint.petMaintenance({ apply: true, env, db: fresh });
      assert.equal(first.mode, "aplicado");
      if (first.mode !== "aplicado") return;
      assert.ok(first.purgedScans >= 1 && first.purgedLimiters >= 1);
      assert.equal(await db.petScan.findUnique({ where: { id: old.id } }), null, "lectura de 100 días purgada");
      assert.ok(await db.petScan.findUnique({ where: { id: recent.id } }), "lectura de 10 días conservada");
      assert.equal((await db.petScanDaily.findFirstOrThrow({ where: { petId } })).count, 7, "agregado diario conservado");
      assert.equal(first.dailyRowsAfter, first.dailyRows, "ningún agregado eliminado");
      assert.equal(await db.publicRateLimit.findUnique({ where: { id: petOld.id } }), null, "limitador Pet vencido eliminado");
      assert.ok(await db.publicRateLimit.findUnique({ where: { id: petRecent.id } }), "limitador Pet vigente conservado");
      assert.ok(await db.publicRateLimit.findUnique({ where: { id: localOld.id } }), "limitadores de otros productos intactos");
      const second = await maint.petMaintenance({ apply: true, env, db: fresh });
      assert.equal(second.mode, "aplicado");
      if (second.mode !== "aplicado") return;
      assert.deepEqual([second.purgedScans, second.purgedLimiters], [0, 0], "idempotente");
    } finally {
      await fresh.$disconnect();
      await db.$executeRawUnsafe(`ALTER DATABASE "${database.replace(/"/g, "")}" RESET smartnfc.pet_env`);
      await db.publicRateLimit.deleteMany({ where: { keyHash: key } });
    }
  });

  await t.test("ningún código privado en logs", () => {
    const all = logged.join("\n");
    assert.ok(allPrivate.every(c => !all.includes(c)));
  });
});
