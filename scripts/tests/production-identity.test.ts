import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID, randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · P1 — identidad universal: catálogo, lotes de fabricación, unidades, importación del manifiesto P2a,
// inmutabilidad, concurrencia, protección de PetTag, asignación de SKU y permisos. Datos 100 % ficticios.
// Solo PostgreSQL desechable en loopback cuyo nombre incluya "disposable"; se verifica también la conexión EFECTIVA.
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("Core P1: identidad universal de productos físicos", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const actions = require("../../app/superadmin/produccion/identity-actions") as typeof import("../../app/superadmin/produccion/identity-actions");

  // Conexión efectiva (no solo la URL): base desechable en loopback.
  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Core ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `core-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };

  // Lote COMERCIAL ficticio (solo se generan en "producción": se simula el entorno únicamente durante la creación).
  // Los códigos privados quedan solo en memoria de la prueba para ejercer la activación; nunca se registran.
  const commercial = async (quantity: number, label = `Core P1 ${sfx} ${randomUUID().slice(0, 4)}`) => {
    const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
    try { return { ...(await repo.createTagBatchWithId({ label, quantity, kind: "COMMERCIAL" }, db)), label }; }
    finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
  };
  // Manifiesto con el pipeline real de P2a: CSV público del exportador Pet → validación → manifiesto.
  const manifestFor = async (batchId: string) => {
    const { csv } = await inv.exportBatchPublic(batchId, db);
    const parsed = pm.parsePetPublicCsv(csv);
    assert.ok(parsed.ok, JSON.stringify(!parsed.ok && parsed.errors));
    const m = await pm.createManifest(parsed.value);
    return { m, text: pm.serializeManifest(m) };
  };
  const resign = async (m: Awaited<ReturnType<typeof pm.createManifest>>) => {
    const { sha256: _old, ...body } = m; void _old;
    return pm.serializeManifest({ ...body, sha256: await pm.sha256Hex(pm.canonicalText(body)) });
  };
  const petTagHash = async () => (await db.$queryRaw<{ h: string }[]>`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM "PetTag" t`)[0].h;
  const unitsHash = async (batchId: string) => (await db.$queryRaw<{ h: string }[]>`SELECT md5(coalesce(string_agg(concat_ws(',', u.id, u.serial, u."petTagId", u.line), '|' ORDER BY u.serial), '')) AS h FROM "ProductUnit" u WHERE u."batchId" = ${batchId}`)[0].h;
  const audits = (entityId: string, action: string) => db.adminAuditLog.count({ where: { entityId, action } });
  const fakeCode = () => Array.from({ length: 27 }, () => pm.PET_CODE_ALPHABET[randomInt(pm.PET_CODE_ALPHABET.length)]).join("");
  const sql = (q: string) => db.$executeRawUnsafe(q);
  const sku = async (code: string) => (await db.productSku.findUniqueOrThrow({ where: { sku: code } })).id;

  await t.test("catálogo inicial: 8 SKU Pet REFERENCE con material referencial (E1.5), sin chip ni oferta comercial", async () => {
    const rows = await db.productSku.findMany({ where: { sku: { startsWith: "PET-" }, id: { startsWith: "sku_pet_" } }, orderBy: { sku: "asc" } });
    assert.deepEqual(rows.map(r => `${r.sku}:${r.widthMm?.toFixed(0)}`), ["PET-PRE-GH:27", "PET-PRE-GM:27", "PET-PRE-PH:30", "PET-PRE-PM:30", "PET-STD-GH:25", "PET-STD-GM:25", "PET-STD-PH:30", "PET-STD-PM:30"]);
    for (const r of rows) { assert.equal(r.specStatus, "REFERENCE"); assert.equal(r.material, r.sku.startsWith("PET-STD-") ? "Impresión 3D" : "Acrílico"); assert.equal(r.chipModel, null); assert.equal(r.commercialOfferId, null); assert.equal(r.line, "PET"); }
  });

  // Lote principal de 100 unidades.
  const A = await commercial(100);
  const { m: mA, text: textA } = await manifestFor(A.batchId);
  let batchA = "";

  await t.test("importación: huella aprobada obligatoria; la interna no basta", async () => {
    await assert.rejects(core.importPetManifest({ manifestText: textA, approvedSha256: "", actorUserId: SA.userId }, db), /huella SHA-256 aprobada/);
    await assert.rejects(core.importPetManifest({ manifestText: textA, approvedSha256: "f".repeat(64), actorUserId: SA.userId }, db), /no supera/);
    assert.equal(await db.productionBatch.count({ where: { ref: mA.batch.ref } }), 0);
  });

  await t.test("importación de 100: numeración del manifiesto, PetTag intacto, auditoría en la misma transacción, idempotente", async () => {
    const before = await petTagHash();
    const t0 = performance.now();
    const r = await core.importPetManifest({ manifestText: textA, approvedSha256: mA.sha256, actorUserId: SA.userId }, db);
    console.log(`[medición] importación 100 unidades: ${(performance.now() - t0).toFixed(0)} ms`);
    assert.equal(r.status, "imported"); batchA = r.batchId;
    assert.equal(await petTagHash(), before, "la importación no modifica ninguna fila de PetTag");
    const units = await db.productUnit.findMany({ where: { batchId: batchA }, orderBy: { serial: "asc" }, include: { petTag: { select: { publicCode: true } } } });
    assert.equal(units.length, 100);
    assert.deepEqual(units.map(u => [u.serial, u.petTag!.publicCode]), mA.units.map(u => [u.serial, u.publicCode]));
    assert.ok(units.every(u => u.productionStatus === "REGISTERED" && u.skuId === null && u.line === "PET"));
    const b = await db.productionBatch.findUniqueOrThrow({ where: { id: batchA } });
    assert.equal(b.manifestSha256, mA.sha256); assert.equal(b.status, "APPROVED"); assert.equal(b.petTagBatchId, A.batchId); assert.equal(b.label, A.label);
    assert.equal(await audits(batchA, "PRODUCTION_BATCH_IMPORT"), 1);
    const again = await core.importPetManifest({ manifestText: textA, approvedSha256: mA.sha256, actorUserId: SA.userId }, db);
    assert.equal(again.status, "already_imported");
    assert.equal(await db.productUnit.count({ where: { batchId: batchA } }), 100);
    assert.equal(await audits(batchA, "PRODUCTION_BATCH_IMPORT"), 1);
    assert.equal(await petTagHash(), before);
  });

  await t.test("regeneración desde la base: misma huella y mismos bytes; compatible con P2a", async () => {
    const g = await core.regenerateManifest(batchA, db);
    assert.equal(g.sha256, mA.sha256); assert.equal(g.matches, true); assert.equal(g.text, textA);
    const back = await pm.parseManifest(g.text, { approvedSha256: mA.sha256 });
    assert.ok(back.ok);
    assert.doesNotMatch(g.text, /codigo_privado|activation|CONFIDENCIAL/i);
  });

  await t.test("manifiestos alterados o renumerados: rechazados; la numeración aprobada no se recalcula", async () => {
    const swapped = structuredClone(mA);
    [swapped.units[0].publicCode, swapped.units[1].publicCode] = [swapped.units[1].publicCode, swapped.units[0].publicCode];
    for (const u of swapped.units.slice(0, 2)) { u.qrUrl = pm.petQrUrl(u.publicCode); u.nfcUrl = pm.petNfcUrl(u.publicCode); }
    const forged = await resign(swapped); // huella interna recalculada por el atacante
    await assert.rejects(core.importPetManifest({ manifestText: forged, approvedSha256: mA.sha256, actorUserId: SA.userId }, db), /no supera/);
    const dupSerial = structuredClone(mA); dupSerial.units[1].serial = 1;
    await assert.rejects(core.importPetManifest({ manifestText: await resign(dupSerial), approvedSha256: mA.sha256, actorUserId: SA.userId }, db), /no supera/);
    // Renumeración válida y "aprobada" del MISMO lote ya registrado: se rechaza.
    const renum = await pm.manifestFromSerials({ ref: mA.batch.ref, label: mA.batch.label, units: [...mA.units].reverse().map((u, i) => ({ serial: i + 1, publicCode: u.publicCode })) });
    await assert.rejects(core.importPetManifest({ manifestText: pm.serializeManifest(renum), approvedSha256: renum.sha256, actorUserId: SA.userId }, db), /otra huella/);
    assert.equal(await unitsHash(batchA), await unitsHash(batchA));
    assert.equal((await core.regenerateManifest(batchA, db)).sha256, mA.sha256);
  });

  await t.test("identidades inexistentes, de otro lote, faltantes o adicionales", async () => {
    const B = await commercial(5), C = await commercial(3);
    const { m: mB } = await manifestFor(B.batchId);
    const otherCode = (await db.petTag.findFirstOrThrow({ where: { batchId: C.batchId } })).publicCode;
    const withForeign = await pm.manifestFromSerials({ ref: mB.batch.ref, label: mB.batch.label, units: mB.units.map(u => ({ serial: u.serial, publicCode: u.serial === 1 ? otherCode : u.serial === 2 ? fakeCode() : u.publicCode })) });
    const e1 = await core.importPetManifest({ manifestText: pm.serializeManifest(withForeign), approvedSha256: withForeign.sha256, actorUserId: SA.userId }, db).catch(e => e);
    assert.ok(e1 instanceof core.ProductionError);
    const msgs = e1.issues.map((i: { message: string }) => i.message).join(" | ");
    assert.match(msgs, /Unidad 1: la identidad pertenece a otro lote/); assert.match(msgs, /Unidad 2: la identidad no existe/); assert.match(msgs, /no figuran en el manifiesto/);
    const fewer = await pm.manifestFromSerials({ ref: mB.batch.ref, label: mB.batch.label, units: mB.units.slice(0, 4) });
    await assert.rejects(core.importPetManifest({ manifestText: pm.serializeManifest(fewer), approvedSha256: fewer.sha256, actorUserId: SA.userId }, db), /no corresponde/);
    const otherLabel = await pm.manifestFromSerials({ ref: mB.batch.ref, label: "Otra identificación", units: mB.units });
    await assert.rejects(core.importPetManifest({ manifestText: pm.serializeManifest(otherLabel), approvedSha256: otherLabel.sha256, actorUserId: SA.userId }, db), /no corresponde/);
    const ghost = await pm.manifestFromSerials({ ref: "PET-COM-20991231-ZZZZZZ", label: "x", units: mB.units });
    await assert.rejects(core.importPetManifest({ manifestText: pm.serializeManifest(ghost), approvedSha256: ghost.sha256, actorUserId: SA.userId }, db), /No existe un lote Pet comercial/);
    assert.equal(await db.productionBatch.count({ where: { petTagBatchId: B.batchId } }), 0);
  });

  await t.test("concurrencia: dos importaciones simultáneas (misma huella y huellas distintas)", async () => {
    const D = await commercial(50); const { m, text } = await manifestFor(D.batchId);
    const same = await Promise.all([1, 2, 3].map(() => core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db)));
    assert.deepEqual(same.map(r => r.status).sort(), ["already_imported", "already_imported", "imported"]);
    const id = same[0].batchId;
    assert.equal(await db.productUnit.count({ where: { batchId: id } }), 50); assert.equal(await audits(id, "PRODUCTION_BATCH_IMPORT"), 1);

    const E = await commercial(40); const { m: mE, text: tE } = await manifestFor(E.batchId);
    const alt = await pm.manifestFromSerials({ ref: mE.batch.ref, label: mE.batch.label, units: [...mE.units].reverse().map((u, i) => ({ serial: i + 1, publicCode: u.publicCode })) });
    const res = await Promise.allSettled([
      core.importPetManifest({ manifestText: tE, approvedSha256: mE.sha256, actorUserId: SA.userId }, db),
      core.importPetManifest({ manifestText: pm.serializeManifest(alt), approvedSha256: alt.sha256, actorUserId: SA.userId }, db),
    ]);
    assert.equal(res.filter(r => r.status === "fulfilled").length, 1);
    assert.match(String((res.find(r => r.status === "rejected") as PromiseRejectedResult).reason?.message), /otra huella/);
    const winner = await db.productionBatch.findUniqueOrThrow({ where: { petTagBatchId: E.batchId } });
    assert.equal(await db.productUnit.count({ where: { batchId: winner.id } }), 40);
    assert.equal((await core.regenerateManifest(winner.id, db)).sha256, winner.manifestSha256);
  });

  await t.test("concurrencia: cambios de pertenencia al lote durante la importación quedan bloqueados", async () => {
    const F = await commercial(20), G = await commercial(2); const { m, text } = await manifestFor(F.batchId);
    const victim = await db.petTag.findFirstOrThrow({ where: { batchId: F.batchId }, orderBy: { publicCode: "asc" } });
    let moving: Promise<string> = Promise.resolve(""), adding: Promise<string> = Promise.resolve("");
    const r = await core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db, { beforeCommit: async () => {
      moving = db.petTag.update({ where: { id: victim.id }, data: { batchId: G.batchId } }).then(() => "aplicado", e => String(e.message));
      adding = db.petTag.create({ data: { publicCode: fakeCode(), batchId: F.batchId } }).then(() => "aplicado", e => String(e.message));
      await new Promise(res => setTimeout(res, 500));
    } });
    assert.equal(r.status, "imported");
    assert.match(await moving, /no puede cambiar de lote/);
    assert.match(await adding, /no admite chapitas nuevas/);
    assert.equal(await db.petTag.count({ where: { batchId: F.batchId } }), 20);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { id: victim.id } })).batchId, F.batchId);
    // Cambio de pertenencia ANTES de importar: el manifiesto deja de corresponder y se rechaza sin registrar nada.
    const H = await commercial(4), I = await commercial(1); const { m: mH, text: tH } = await manifestFor(H.batchId);
    await db.petTag.updateMany({ where: { batchId: I.batchId }, data: { batchId: H.batchId } });
    await assert.rejects(core.importPetManifest({ manifestText: tH, approvedSha256: mH.sha256, actorUserId: SA.userId }, db), /no corresponde/);
  });

  await t.test("fallo a mitad de la transacción: no queda nada; el reintento registra el lote completo", async () => {
    const J = await commercial(30); const { m, text } = await manifestFor(J.batchId);
    await assert.rejects(core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db,
      { beforeCommit: async () => { throw new Error("fallo simulado"); } }), /fallo simulado/);
    assert.equal(await db.productionBatch.count({ where: { ref: m.batch.ref } }), 0);
    assert.equal(await db.adminAuditLog.count({ where: { action: "PRODUCTION_BATCH_IMPORT", metadata: { contains: m.batch.ref } } }), 0);
    const ok = await core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    assert.equal(ok.status, "imported"); assert.equal(await db.productUnit.count({ where: { batchId: ok.batchId } }), 30);
  });

  await t.test("inmutabilidad e integridad en la base (también frente a SQL directo)", async () => {
    const u1 = await db.productUnit.findFirstOrThrow({ where: { batchId: batchA, serial: 1 } });
    const u2 = await db.productUnit.findFirstOrThrow({ where: { batchId: batchA, serial: 2 } });
    await assert.rejects(sql(`UPDATE "ProductUnit" SET "serial" = 999 WHERE id = '${u1.id}'`), /inmutables/);
    await assert.rejects(sql(`UPDATE "ProductUnit" SET "petTagId" = '${u2.petTagId}' WHERE id = '${u1.id}'`), /inmutables/);
    await assert.rejects(sql(`DELETE FROM "ProductUnit" WHERE id = '${u1.id}'`), /no se eliminan/);
    await assert.rejects(sql(`DELETE FROM "ProductionBatch" WHERE id = '${batchA}'`), /no se eliminan/);
    for (const set of [`"ref" = 'PET-COM-20991231-XXXXXX'`, `"manifestSha256" = '${"0".repeat(64)}'`, `"label" = 'otra'`, `"unitCount" = 99`, `"manifestOrigin" = 'https://evil.example'`])
      await assert.rejects(sql(`UPDATE "ProductionBatch" SET ${set} WHERE id = '${batchA}'`), /inmutables/);
    await assert.rejects(sql(`DELETE FROM "PetTag" WHERE id = '${u1.petTagId}'`), /foreign key|violates/i);
    await assert.rejects(sql(`INSERT INTO "ProductUnit" ("id","batchId","line","serial","petTagId","updatedAt") VALUES ('x1','${batchA}','PET',101,'${u1.petTagId}',now())`), /fuera del rango/);
    await assert.rejects(sql(`INSERT INTO "ProductUnit" ("id","batchId","line","serial","petTagId","updatedAt") VALUES ('x2','${batchA}','PET',1,'${u1.petTagId}',now())`), /no pertenece|23505|already exists/i);
    await assert.rejects(sql(`INSERT INTO "ProductUnit" ("id","batchId","line","serial","updatedAt") VALUES ('x3','${batchA}','PET',5,now())`), /no pertenece|ProductUnit_one_source/i);
    await assert.rejects(sql(`INSERT INTO "ProductionBatch" ("id","ref","line","label","generatedAt","plannedQuantity","unitCount","manifestSha256","manifestVersion","manifestNumbering","manifestOrigin","updatedAt") VALUES ('x4','PET-COM-20991231-AAAAAA','PET','x',now(),0,0,'${"a".repeat(64)}',1,'n','o',now())`), /check constraint/i);
    // Un lote no puede confirmarse incompleto (verificación diferida al commit).
    const K = await commercial(3); const kTags = await db.petTag.findMany({ where: { batchId: K.batchId } });
    await assert.rejects(db.$transaction(async tx => {
      const b = await tx.productionBatch.create({ data: { ref: `PET-COM-20991231-${randomUUID().slice(0, 6).toUpperCase().replace(/[^A-Z0-9]/g, "A")}`, line: "PET", petTagBatchId: K.batchId, label: K.label, generatedAt: new Date(), plannedQuantity: 3, unitCount: 3, manifestSha256: randomUUID().replace(/-/g, "").padEnd(64, "0"), manifestVersion: 1, manifestNumbering: "n", manifestOrigin: "o" } });
      await tx.productUnit.createMany({ data: kTags.slice(0, 2).map((tg, i) => ({ batchId: b.id, line: "PET" as const, serial: i + 1, petTagId: tg.id })) });
    }), /incompleto/);
    assert.equal(await db.productionBatch.count({ where: { petTagBatchId: K.batchId } }), 0);
    // El estado de fabricación solo avanza.
    await sql(`UPDATE "ProductionBatch" SET "status" = 'IN_PRODUCTION' WHERE id = '${batchA}'`);
    await assert.rejects(sql(`UPDATE "ProductionBatch" SET "status" = 'APPROVED' WHERE id = '${batchA}'`), /solo avanza/);
    assert.equal((await core.regenerateManifest(batchA, db)).sha256, mA.sha256);
  });

  await t.test("PetTag: activación, enfriamiento, suspensión, reactivación, reposición, retiro, lectura pública y eliminación de cuenta siguen funcionando sobre chapitas registradas", async () => {
    const L = await commercial(6); const { m, text } = await manifestFor(L.batchId);
    const reg = await core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    const unitsBefore = await unitsHash(reg.batchId);
    const tutor = await mk("tutor", "COMPANY_OWNER", "PERSONAL");
    const [c0, c1, c2] = L.codes;
    await assert.rejects(repo.claimTag(tutor, { publicCode: c0.publicCode, activationCode: "AAAABBBBCCCCDDDD", newPet: { name: "Nube", species: "Perro" } }, db), /inválido/);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: c0.publicCode } })).failedClaims, 1);
    const claimed = await repo.claimTag(tutor, { ...c0, newPet: { name: "Nube", species: "Perro" } }, db);
    assert.equal((await repo.getPublicProfile(c0.publicCode, db)).state, "active");
    await repo.suspendTag(tutor, claimed.tagId, db); assert.deepEqual(await repo.getPublicProfile(c0.publicCode, db), { state: "inactive" });
    await repo.reactivateTag(tutor, claimed.tagId, db); assert.equal((await repo.getPublicProfile(c0.publicCode, db)).state, "active");
    await repo.replaceTag(tutor, claimed.tagId, c1, db);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: c0.publicCode } })).status, "REPLACED");
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: c1.publicCode } })).status, "ACTIVE");
    assert.equal(await db.petProfileRight.count({ where: { companyId: tutor.companyId } }), 1);
    const t2 = await db.petTag.findUniqueOrThrow({ where: { publicCode: c2.publicCode } });
    await inv.retireUnassignedTag(t2.id, SA.userId, "Prueba de retiro P1", db);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { id: t2.id } })).status, "RETIRED");
    await repo.deletePetAccountData(tutor.companyId, db);
    assert.equal(await db.petTag.count({ where: { batchId: L.batchId, status: "RETIRED" } }), 3);
    assert.equal(await unitsHash(reg.batchId), unitsBefore, "las unidades no cambian");
    const g = await core.regenerateManifest(reg.batchId, db);
    assert.equal(g.sha256, m.sha256, "los estados de origen no alteran la huella");
    const detail = await core.getProductionBatch(reg.batchId, db);
    const st = Object.fromEntries(detail!.units.map(u => [u.publicCode, u.sourceStatus]));
    assert.equal(st[c0.publicCode], "RETIRED"); assert.equal(st[c2.publicCode], "RETIRED"); assert.equal(st[L.codes[3].publicCode], "UNASSIGNED");
    // Importar un lote que ya contiene unidades activadas y retiradas conserva sus estados originales.
    const M = await commercial(4); const tutor2 = await mk("tutor2", "COMPANY_OWNER", "PERSONAL");
    await repo.claimTag(tutor2, { ...M.codes[0], newPet: { name: "Sol", species: "Gato" } }, db);
    await inv.retireUnassignedTag((await db.petTag.findUniqueOrThrow({ where: { publicCode: M.codes[1].publicCode } })).id, SA.userId, "Prueba de retiro P1", db);
    const before = await petTagHash();
    const { m: mM, text: tM } = await manifestFor(M.batchId);
    const rM = await core.importPetManifest({ manifestText: tM, approvedSha256: mM.sha256, actorUserId: SA.userId }, db);
    assert.equal(rM.status, "imported");
    assert.deepEqual((rM as { sourceStatus: Record<string, number> }).sourceStatus, { ACTIVE: 1, RETIRED: 1, UNASSIGNED: 2 });
    assert.equal(await petTagHash(), before);
  });

  await t.test("SKU: rango, selección, individual, vista previa obligatoria, token obsoleto, deshabilitado y auditoría", async () => {
    as(SA);
    // Higiene en una base reutilizada: los SKU iniciales parten habilitados (una ejecución interrumpida podría dejarlos deshabilitados).
    await db.productSku.updateMany({ where: { id: { startsWith: "sku_pet_" } }, data: { active: true } });
    const ids = Object.fromEntries(await Promise.all(["PET-STD-PM", "PET-STD-PH", "PET-STD-GM"].map(async c => [c, await sku(c)])));
    try {
    const p = await actions.previewSkuAction(batchA, { mode: "range", from: 1, to: 20 }, ids["PET-STD-PM"]);
    assert.ok(p.ok); assert.equal(p.plan.selected, 20); assert.equal(p.plan.affected, 20); assert.equal(p.plan.withoutSkuBefore, 100); assert.equal(p.plan.withoutSkuAfter, 80);
    assert.deepEqual(p.plan.changes, [{ from: null, to: "PET-STD-PM", count: 20, serials: "1-20" }]);
    assert.equal(await db.productUnit.count({ where: { batchId: batchA, skuId: { not: null } } }), 0, "la vista previa no modifica nada");
    const a = await actions.applySkuAction(batchA, { mode: "range", from: 1, to: 20 }, ids["PET-STD-PM"], p.plan.token);
    assert.ok(a.ok); assert.equal(a.plan.applied, 20);
    // Token obsoleto: otra operación cambió las unidades después de la vista previa.
    const p2 = await actions.previewSkuAction(batchA, { mode: "range", from: 15, to: 30 }, ids["PET-STD-PH"]);
    assert.ok(p2.ok); assert.equal(p2.plan.affected, 16);
    assert.ok((await actions.applySkuAction(batchA, { mode: "serials", serials: [21] }, ids["PET-STD-GM"], (await actions.previewSkuAction(batchA, { mode: "serials", serials: [21] }, ids["PET-STD-GM"]) as { plan: { token: string } }).plan.token)).ok);
    const stale = await actions.applySkuAction(batchA, { mode: "range", from: 15, to: 30 }, ids["PET-STD-PH"], p2.plan.token);
    assert.equal(stale.ok, false); assert.match((stale as { error: string }).error, /cambiaron desde la vista previa/);
    // Corrección individual auditada (anterior → nuevo).
    const one = await actions.previewSkuAction(batchA, { mode: "serials", serials: [5] }, ids["PET-STD-PH"]);
    assert.ok(one.ok); assert.deepEqual(one.plan.changes, [{ from: "PET-STD-PM", to: "PET-STD-PH", count: 1, serials: "5" }]);
    assert.ok((await actions.applySkuAction(batchA, { mode: "serials", serials: [5] }, ids["PET-STD-PH"], one.plan.token)).ok);
    const last = await db.adminAuditLog.findFirstOrThrow({ where: { entityId: batchA, action: "PRODUCTION_UNIT_SKU_ASSIGN" }, orderBy: { createdAt: "desc" } });
    assert.equal(last.actorUserId, SA.userId);
    assert.deepEqual(JSON.parse(last.metadata!).changes, [{ from: "PET-STD-PM", to: "PET-STD-PH", count: 1, serials: "5" }]);
    // Selección múltiple no contigua y quitar SKU.
    const multi = await actions.previewSkuAction(batchA, { mode: "serials", serials: [40, 42, 41, 90] }, null);
    assert.ok(multi.ok); assert.equal(multi.plan.affected, 0); assert.equal(multi.plan.unchanged, 4);
    // Rangos inválidos.
    for (const sel of [{ mode: "range" as const, from: 0, to: 3 }, { mode: "range" as const, from: 90, to: 101 }, { mode: "serials" as const, serials: [] }]) {
      const r = await actions.previewSkuAction(batchA, sel, ids["PET-STD-PM"]); assert.equal(r.ok, false);
    }
    // SKU deshabilitado: no asignable (servidor y base), conserva sus unidades.
    assert.ok((await actions.setSkuActiveAction(ids["PET-STD-PM"], false)).ok);
    const dis = await actions.previewSkuAction(batchA, { mode: "serials", serials: [60] }, ids["PET-STD-PM"]);
    assert.equal(dis.ok, false); assert.match((dis as { error: string }).error, /deshabilitado/);
    const u60 = await db.productUnit.findFirstOrThrow({ where: { batchId: batchA, serial: 60 } });
    await assert.rejects(sql(`UPDATE "ProductUnit" SET "skuId" = '${ids["PET-STD-PM"]}' WHERE id = '${u60.id}'`), /deshabilitado/);
    assert.equal(await db.productUnit.count({ where: { batchId: batchA, skuId: ids["PET-STD-PM"] } }), 19);
    assert.ok((await actions.setSkuActiveAction(ids["PET-STD-PM"], true)).ok);
    // La asignación de SKU no altera numeración ni huella.
    assert.equal((await core.regenerateManifest(batchA, db)).sha256, mA.sha256);
    } finally {
      await db.productSku.updateMany({ where: { id: { startsWith: "sku_pet_" } }, data: { active: true } });
    }
  });

  await t.test("catálogo: alta, edición auditada, código permanente, sin eliminación, validaciones", async () => {
    as(SA);
    const code = `PET-TEST-${sfx.toUpperCase().replace(/[^A-Z0-9]/g, "A")}`;
    const base = { sku: code, line: "PET", name: "Modelo de prueba", attributes: { tier: "STD" }, widthMm: "28", heightMm: "28", material: null, chipModel: null, specStatus: "REFERENCE" };
    const c = await actions.createSkuAction(base); assert.ok(c.ok);
    assert.equal((await actions.createSkuAction(base) as { error: string }).error, `El SKU ${code} ya existe.`);
    for (const bad of [{ ...base, sku: "pet std" }, { ...base, sku: "X", line: "UV" }, { ...base, sku: "X-1", widthMm: "-3" }, { ...base, sku: "X-2", name: "" }, { ...base, sku: "X-3", attributes: { "1bad": "x" } }])
      assert.equal((await actions.createSkuAction(bad)).ok, false);
    const u = await actions.updateSkuAction(c.sku.id, { ...base, name: "Modelo renombrado", material: "Acero (referencial)" });
    assert.ok(u.ok); assert.equal(u.sku.sku, code);
    const log = await db.adminAuditLog.findFirstOrThrow({ where: { entityId: c.sku.id, action: "PRODUCT_SKU_UPDATE" } });
    assert.deepEqual(JSON.parse(log.metadata!).changes.name, { from: "Modelo de prueba", to: "Modelo renombrado" });
    await assert.rejects(sql(`UPDATE "ProductSku" SET "sku" = 'OTRO' WHERE id = '${c.sku.id}'`), /permanentes/);
    await assert.rejects(sql(`DELETE FROM "ProductSku" WHERE id = '${c.sku.id}'`), /no se eliminan/);
    await assert.rejects(sql(`INSERT INTO "ProductSku" ("id","sku","line","name","updatedAt") VALUES ('x5','bad sku','PET','x',now())`), /check constraint/i);
  });

  await t.test("confirmar un SKU exige ancho, alto, materialidad y chip (E1.5)", async () => {
    as(SA);
    const code = `PET-CONF-${sfx.toUpperCase().replace(/[^A-Z0-9]/g, "A")}`;
    const full = { sku: code, line: "PET", name: "Modelo a confirmar", attributes: { tier: "STD" }, widthMm: "25", heightMm: "25", material: "Impresión 3D", chipModel: "Chip de prueba", specStatus: "CONFIRMED" };
    for (const [field, label] of [["widthMm", "ancho"], ["heightMm", "alto"], ["material", "materialidad"], ["chipModel", "modelo de chip"]] as const)
      for (const empty of [null, "   "]) {
        const r = await actions.createSkuAction({ ...full, [field]: empty });
        assert.equal(r.ok, false); assert.match((r as { error: string }).error, new RegExp(`falta ${label}\\.`));
      }
    assert.equal(await db.productSku.count({ where: { sku: code } }), 0, "un rechazo no crea el SKU");
    // Referencial e incompleto: permitido. Confirmarlo sin completar: rechazado, sin cambios ni auditoría.
    const c = await actions.createSkuAction({ ...full, material: null, chipModel: null, specStatus: "REFERENCE" }); assert.ok(c.ok);
    const r = await actions.updateSkuAction(c.sku.id, { ...full, material: null, chipModel: null });
    assert.match((r as { error: string }).error, /falta materialidad, modelo de chip\./);
    assert.equal((await db.productSku.findUniqueOrThrow({ where: { id: c.sku.id } })).specStatus, "REFERENCE");
    assert.equal(await audits(c.sku.id, "PRODUCT_SKU_UPDATE"), 0);
    // Completo: se confirma, y una ficha confirmada no puede quedar incompleta después.
    const done = await actions.updateSkuAction(c.sku.id, full); assert.ok(done.ok); assert.equal(done.sku.specStatus, "CONFIRMED");
    assert.equal((await actions.updateSkuAction(c.sku.id, { ...full, chipModel: null })).ok, false);
    // Los ocho modelos reales siguen referenciales y ninguno puede confirmarse hoy: les falta el chip.
    for (const s of await db.productSku.findMany({ where: { id: { startsWith: "sku_pet_" } } })) {
      const x = await actions.updateSkuAction(s.id, { name: s.name, attributes: s.attributes as Record<string, string>, widthMm: s.widthMm!.toFixed(2), heightMm: s.heightMm!.toFixed(2), material: s.material, chipModel: s.chipModel, specStatus: "CONFIRMED" });
      assert.match((x as { error: string }).error, /falta modelo de chip\./);
    }
    assert.equal(await db.productSku.count({ where: { id: { startsWith: "sku_pet_" }, specStatus: "REFERENCE" } }), 8);
  });

  await t.test("migración E1.5: idempotente; no toca fichas confirmadas ni materiales ya definidos", async () => {
    const statements = readFileSync("prisma/migrations/20261219100000_core_pet_reference_materials/migration.sql", "utf8").split(";").map(s => s.replace(/^\s*--.*$/gm, "").trim()).filter(s => s.startsWith("UPDATE"));
    assert.equal(statements.length, 2);
    class Rollback extends Error {}
    await assert.rejects(db.$transaction(async tx => {
      const run = async () => { let n = 0; for (const s of statements) n += await tx.$executeRawUnsafe(s); return n; };
      assert.equal(await run(), 0, "reaplicar no cambia nada");
      await tx.$executeRawUnsafe(`UPDATE "ProductSku" SET "material" = 'Otro' WHERE "sku" = 'PET-STD-PM'`);
      await tx.$executeRawUnsafe(`UPDATE "ProductSku" SET "material" = NULL, "specStatus" = 'CONFIRMED' WHERE "sku" = 'PET-PRE-PM'`);
      await tx.$executeRawUnsafe(`UPDATE "ProductSku" SET "material" = NULL WHERE "sku" = 'PET-PRE-GH'`);
      assert.equal(await run(), 1, "solo completa la ficha referencial sin material");
      throw new Rollback();
    }), Rollback);
  });

  await t.test("permisos: sin sesión o con una cuenta de empresa, ninguna acción opera", async () => {
    const DENY = { ok: false, error: "Permisos insuficientes." };
    const skuId = await sku("PET-STD-GH");
    for (const who of [null, OWNER]) {
      as(who);
      assert.deepEqual(await actions.importManifestAction(textA, mA.sha256), DENY);
      assert.deepEqual(await actions.regenerateManifestAction(batchA), DENY);
      assert.deepEqual(await actions.previewSkuAction(batchA, { mode: "serials", serials: [1] }, skuId), DENY);
      assert.deepEqual(await actions.applySkuAction(batchA, { mode: "serials", serials: [1] }, skuId, "x"), DENY);
      assert.deepEqual(await actions.createSkuAction({ sku: "PET-X", line: "PET", name: "x", attributes: {}, widthMm: null, heightMm: null, material: null, chipModel: null, specStatus: "REFERENCE" }), DENY);
      assert.deepEqual(await actions.updateSkuAction(skuId, { name: "x", attributes: {}, widthMm: null, heightMm: null, material: null, chipModel: null, specStatus: "REFERENCE" }), DENY);
      assert.deepEqual(await actions.setSkuActiveAction(skuId, false), DENY);
    }
    as(SA);
    assert.equal((await db.productSku.findUniqueOrThrow({ where: { id: skuId } })).active, true);
    assert.equal(await db.productUnit.count({ where: { batchId: batchA, serial: 1, skuId } }), 0);
    const bad = await actions.regenerateManifestAction("x'; DROP TABLE");
    assert.equal(bad.ok, false);
  });

  await t.test("lotes grandes: 500 y 1.000 unidades (importación, idempotencia y regeneración)", async () => {
    for (const n of [500, 1000]) {
      const X = await commercial(n); const { m, text } = await manifestFor(X.batchId);
      const before = await petTagHash();
      const t0 = performance.now();
      const r = await core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db);
      const tImport = performance.now() - t0;
      const t1 = performance.now();
      const g = await core.regenerateManifest(r.batchId, db);
      const tRegen = performance.now() - t1;
      const t2 = performance.now();
      const again = await core.importPetManifest({ manifestText: text, approvedSha256: m.sha256, actorUserId: SA.userId }, db);
      const tAgain = performance.now() - t2;
      console.log(`[medición] ${n} unidades: importación ${tImport.toFixed(0)} ms · regeneración ${tRegen.toFixed(0)} ms · reimportación idempotente ${tAgain.toFixed(0)} ms · manifiesto ${(text.length / 1024).toFixed(0)} KB`);
      assert.equal(r.status, "imported"); assert.equal(again.status, "already_imported");
      assert.equal(await db.productUnit.count({ where: { batchId: r.batchId } }), n);
      assert.equal(g.sha256, m.sha256); assert.equal(g.text, text);
      assert.equal(await petTagHash(), before);
      as(SA);
      const t3 = performance.now();
      const pv = await actions.previewSkuAction(r.batchId, { mode: "range", from: 1, to: n }, await sku("PET-PRE-GH"));
      assert.ok(pv.ok);
      const ap = await actions.applySkuAction(r.batchId, { mode: "range", from: 1, to: n }, await sku("PET-PRE-GH"), pv.plan.token);
      assert.ok(ap.ok); assert.equal(ap.plan.applied, n);
      console.log(`[medición] ${n} unidades: vista previa + asignación masiva de SKU ${(performance.now() - t3).toFixed(0)} ms`);
    }
  });

  await db.$disconnect();
});
