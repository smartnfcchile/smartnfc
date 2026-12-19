import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · E1.2 — asistente de creación de lotes comerciales: permisos, validación de SKU (solo activos y
// CONFIRMADOS), atomicidad, numeración y huella idénticas a P2a, SKU por tramo, archivo privado entregado una vez y nunca
// guardado, idempotencia ante doble clic/reintento/carrera, interrupciones (pérdida de conexión, recarga durante la
// operación, fallo entre identidades Pet y registro Core), recuperación de la referencia y verificación del archivo
// privado solo por su huella, lotes existentes intactos y medición con 1 000 unidades.
// Datos 100 % ficticios. Solo PostgreSQL desechable en loopback cuyo nombre incluya "disposable".
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("E1.2: asistente de creación de lotes comerciales", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  let revalidateFails = false; // simula un fallo DESPUÉS del commit (al refrescar la caché de Next)
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => { if (revalidateFails) throw new Error("caché no disponible"); } };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const nb = require("../../lib/production/new-batch") as typeof import("../../lib/production/new-batch");
  const kit = require("../../lib/production/card-kit") as typeof import("../../lib/production/card-kit");
  const codes = require("../../lib/pet/codes") as typeof import("../../lib/pet/codes");
  const act = require("../../app/superadmin/produccion/batch-actions") as typeof import("../../app/superadmin/produccion/batch-actions");
  const ida = require("../../app/superadmin/produccion/identity-actions") as typeof import("../../app/superadmin/produccion/identity-actions");
  const masc = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Nuevo lote ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `nuevo-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const prod = async <T>(fn: () => Promise<T>) => {
    const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
    try { return await fn(); } finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
  };
  const sku = (code: string, specStatus: "CONFIRMED" | "REFERENCE", active = true, line: "PET" = "PET") =>
    db.productSku.create({ data: { sku: `${code}-${sfx}`.toUpperCase(), name: `Modelo ${code}`, line, specStatus, active, attributes: {} } });
  const PM = await sku("PM", "CONFIRMED"), PH = await sku("PH", "CONFIRMED"), REF = await sku("REF", "REFERENCE"), OFF = await sku("OFF", "CONFIRMED", false);
  const counts = async () => ({ batches: await db.petTagBatch.count(), tags: await db.petTag.count(), pb: await db.productionBatch.count(), units: await db.productUnit.count(),
    creations: await db.productionBatchCreation.count(), audits: await db.adminAuditLog.count({ where: { action: "PRODUCTION_BATCH_CREATE" } }) });
  const allTags = async () => (await db.$queryRaw<{ h: string }[]>`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM "PetTag" t`)[0].h;
  const err = (r: { ok: boolean }) => { assert.equal(r.ok, false, JSON.stringify(r).slice(0, 300)); return (r as unknown as { error: string }).error; };
  const ok = <T extends { ok: boolean }>(r: T) => { assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); return (r as Extract<T, { ok: true }>); };
  const input = (o: Partial<Parameters<typeof act.createCommercialBatchAction>[0]> = {}) =>
    ({ line: "PET", label: `Primer lote ${sfx} ${randomUUID().slice(0, 4)}`, notes: "Observación ficticia", lines: [{ skuId: PM.id, quantity: 60 }, { skuId: PH.id, quantity: 40 }], requestKey: randomUUID(), ...o });

  // Lotes comerciales existentes (uno con una chapita ACTIVA, otro registrado en Core): deben quedar intactos.
  const existing = await prod(() => repo.createTagBatchWithId({ label: `Existente ${sfx}`, quantity: 3, kind: "COMMERCIAL", createdByUserId: SA.userId }, db));
  const tutor = await mk("tutor", "COMPANY_OWNER", "PERSONAL");
  await repo.claimTag(tutor, { ...existing.codes[0], newPet: { name: "Intacta", species: "Perro" } }, db);
  {
    const csv = pm.parsePetPublicCsv((await inv.exportBatchPublic(existing.batchId, db)).csv);
    assert.ok(csv.ok); const m = await pm.createManifest(csv.value);
    await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
  }
  const pbBefore = new Map((await db.$queryRaw<{ id: string; r: string }[]>`SELECT b.id, b::text AS r FROM "ProductionBatch" b`).map(x => [x.id, x.r]));
  const rowsBefore = new Map((await db.$queryRaw<{ id: string; r: string }[]>`SELECT t.id, t::text AS r FROM "PetTag" t`).map(x => [x.id, x.r]));

  await t.test("permisos: solo SUPERADMIN crea lotes", async () => {
    const before = await counts();
    for (const who of [null, OWNER]) { as(who); assert.equal(err(await prod(() => act.createCommercialBatchAction(input()))), "Permisos insuficientes."); }
    assert.deepEqual(await counts(), before);
  });

  await t.test("opciones: solo SKU activos; los no confirmados aparecen pero no se pueden elegir", async () => {
    const o = await nb.getBatchCreationOptions(db);
    assert.deepEqual(o.lines.map(l => l.line), ["PET"]);
    const ids = new Map(o.skus.map(s => [s.id, s]));
    assert.equal(ids.get(PM.id)?.selectable, true); assert.equal(ids.get(REF.id)?.selectable, false); assert.equal(ids.has(OFF.id), false);
  });

  await t.test("validación: nada se crea ante datos inválidos", async () => {
    as(SA);
    const before = await counts();
    const cases: [Partial<Parameters<typeof act.createCommercialBatchAction>[0]>, RegExp][] = [
      [{ requestKey: "no-es-uuid" }, /clave de la solicitud/],
      [{ line: "LOCAL" }, /familia/],
      [{ label: "   " }, /nombre del lote es obligatorio/],
      [{ label: "x".repeat(81) }, /máximo 80/],
      [{ notes: "x".repeat(501) }, /500/],
      [{ lines: [] }, /al menos un SKU/],
      [{ lines: [{ skuId: PM.id, quantity: 0 }] }, /entero mayor que cero/],
      [{ lines: [{ skuId: PM.id, quantity: 1.5 }] }, /entero mayor que cero/],
      [{ lines: [{ skuId: PM.id, quantity: 1 }, { skuId: PM.id, quantity: 1 }] }, /una sola vez/],
      [{ lines: [{ skuId: PM.id, quantity: 600 }, { skuId: PH.id, quantity: 401 }] }, /máximo 1000/],
      [{ lines: [{ skuId: REF.id, quantity: 5 }] }, /ficha confirmada/],
      [{ lines: [{ skuId: PM.id, quantity: 5 }, { skuId: OFF.id, quantity: 5 }] }, /deshabilitado/],
      [{ lines: [{ skuId: "noexiste", quantity: 5 }] }, /no existe/],
      [{ lines: [{ skuId: "x'; DROP", quantity: 5 }] }, /SKU inválido/],
    ];
    for (const [o, re] of cases) assert.match(err(await prod(() => act.createCommercialBatchAction(input(o)))), re, JSON.stringify(o).slice(0, 80));
    assert.deepEqual(await counts(), before);
  });

  await t.test("fuera de producción no se crean lotes comerciales", async () => {
    as(SA);
    const before = await counts();
    assert.match(err(await act.createCommercialBatchAction(input())), /solo pueden generarse en producción/);
    assert.deepEqual(await counts(), before);
  });

  let main: Extract<import("../../lib/production/new-batch").NewBatchResult, { status: "created" }>;
  const mainInput = input({ label: `Lote demo 100 ${sfx}` });
  await t.test("creación de 100 unidades: lote, numeración, SKU por tramo, manifiesto P2a y auditoría", async () => {
    as(SA);
    const before = await counts();
    const r = ok(await prod(() => act.createCommercialBatchAction(mainInput)));
    assert.equal(r.result.status, "created");
    main = r.result as typeof main;
    assert.match(main.ref, /^PET-COM-\d{8}-[A-Z0-9]{6}$/);
    assert.equal(main.unitCount, 100);
    assert.deepEqual(main.plan.map(p => [p.sku, p.quantity, p.from, p.to]), [[PM.sku, 60, 1, 60], [PH.sku, 40, 61, 100]]);
    const after = await counts();
    assert.deepEqual({ ...after }, { batches: before.batches + 1, tags: before.tags + 100, pb: before.pb + 1, units: before.units + 100, creations: before.creations + 1, audits: before.audits + 1 });

    const pb = await db.productionBatch.findUniqueOrThrow({ where: { id: main.batchId }, include: { petTagBatch: true } });
    assert.equal(pb.petTagBatch!.kind, "COMMERCIAL"); assert.equal(pb.petTagBatch!.quantity, 100); assert.equal(pb.label, mainInput.label);
    assert.equal(inv.batchRef(pb.petTagBatch!.id, pb.petTagBatch!.createdAt, "COMMERCIAL"), main.ref);
    // El manifiesto creado es EXACTAMENTE el que P2a generaría desde el CSV público del lote (misma numeración y huella).
    const csv = pm.parsePetPublicCsv((await inv.exportBatchPublic(pb.petTagBatchId!, db)).csv);
    assert.ok(csv.ok);
    const p2a = await pm.createManifest(csv.value);
    assert.equal(p2a.sha256, pb.manifestSha256); assert.equal(main.manifestSha256, p2a.sha256);
    const regenerated = await core.regenerateManifest(main.batchId, db);
    assert.equal(regenerated.sha256, p2a.sha256);
    // Numeración 1…100 sin huecos, SKU por tramo, todas REGISTERED y sin activar.
    const units = await db.productUnit.findMany({ where: { batchId: main.batchId }, orderBy: { serial: "asc" }, include: { petTag: true } });
    assert.deepEqual(units.map(u => u.serial), Array.from({ length: 100 }, (_, i) => i + 1));
    assert.ok(units.every(u => u.skuId === (u.serial <= 60 ? PM.id : PH.id)));
    assert.ok(units.every(u => u.productionStatus === "REGISTERED" && u.petTag!.status === "UNASSIGNED"));
    assert.deepEqual(units.map(u => u.petTag!.publicCode), p2a.units.map(u => u.publicCode));
    // La orden de fabricación es accesible y su verificación de huella pasa.
    const snap = await core.getOrderSnapshot(main.batchId, db);
    assert.ok(snap); assert.equal(snap.batch.ref, main.ref);
    // Auditoría y registro de la solicitud, sin códigos privados.
    const audit = await db.adminAuditLog.findFirstOrThrow({ where: { action: "PRODUCTION_BATCH_CREATE", entityId: main.batchId } });
    const meta = JSON.parse(audit.metadata ?? "{}");
    assert.equal(meta.requestKey, mainInput.requestKey); assert.equal(meta.notes, "Observación ficticia"); assert.equal(meta.unitCount, 100);
    assert.deepEqual(meta.plan.map((p: { sku: string }) => p.sku), [PM.sku, PH.sku]);
    const creation = await db.productionBatchCreation.findUniqueOrThrow({ where: { productionBatchId: main.batchId } });
    assert.equal(creation.requestKey, mainInput.requestKey); assert.equal(creation.notes, "Observación ficticia");
  });

  await t.test("archivo privado: 100 códigos válidos, legible por el generador de tarjetas, nunca guardado en la base", async () => {
    const f = main.privateFile;
    assert.equal(f.count, 100); assert.equal(f.filename, `${main.ref}-codigos-PRIVADOS.csv`);
    const parsed = kit.parsePrivateCsv(f.csv);
    assert.ok(parsed.ok, (parsed as { error?: string }).error);
    const rows = (parsed as Extract<typeof parsed, { ok: true }>).rows;
    assert.equal(rows.length, 100); assert.ok(rows.every(r => r.ref === main.ref && r.kind === "COMMERCIAL"));
    const tags = await db.petTag.findMany({ where: { publicCode: { in: rows.map(r => r.publicCode) } } });
    assert.equal(tags.length, 100);
    const byCode = new Map(tags.map(tg => [tg.publicCode, tg]));
    for (const r of rows) assert.equal(byCode.get(r.publicCode)!.activationCodeHash, codes.hashActivationCode(r.activationCode));
    // Ningún código privado en claro en auditoría, solicitud ni lote.
    const dump = JSON.stringify([await db.adminAuditLog.findMany({ where: { entityId: main.batchId } }), await db.productionBatchCreation.findMany(), await db.productionBatch.findMany()]);
    for (const r of rows) assert.ok(!dump.includes(r.activationCode));
    // Un código del archivo activa su chapita (flujo normal intacto).
    const owner = await mk("activa", "COMPANY_OWNER", "PERSONAL");
    await repo.claimTag(owner, { publicCode: rows[99].publicCode, activationCode: rows[99].activationCode, newPet: { name: "Demo", species: "Gato" } }, db);
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: rows[99].publicCode } })).status, "ACTIVE");
  });

  await t.test("doble clic / reintento con la misma clave: devuelve el mismo lote y no crea otro ni reentrega el archivo", async () => {
    as(SA);
    const before = await counts();
    const r = ok(await prod(() => act.createCommercialBatchAction(mainInput)));
    assert.equal(r.result.status, "already_created"); assert.equal(r.result.batchId, main.batchId); assert.equal(r.result.ref, main.ref);
    assert.ok(!("privateFile" in r.result));
    assert.deepEqual(await counts(), before);
  });

  await t.test("misma clave con datos distintos: rechazo sin cambios", async () => {
    as(SA);
    const before = await counts();
    assert.match(err(await prod(() => act.createCommercialBatchAction({ ...mainInput, label: "Otro nombre" }))), /otro lote con datos distintos/);
    assert.match(err(await prod(() => act.createCommercialBatchAction({ ...mainInput, lines: [{ skuId: PM.id, quantity: 100 }] }))), /otro lote con datos distintos/);
    assert.deepEqual(await counts(), before);
  });

  await t.test("carrera: 8 envíos simultáneos con la misma clave crean exactamente un lote", async () => {
    as(SA);
    const before = await counts();
    const same = input({ lines: [{ skuId: PM.id, quantity: 20 }] });
    const rs = await prod(() => Promise.all(Array.from({ length: 8 }, () => nb.createCommercialBatch({ ...same, actorUserId: SA.userId }, db))));
    assert.equal(rs.filter(r => r.status === "created").length, 1);
    assert.equal(new Set(rs.map(r => r.batchId)).size, 1);
    const after = await counts();
    assert.equal(after.batches, before.batches + 1); assert.equal(after.tags, before.tags + 20); assert.equal(after.creations, before.creations + 1); assert.equal(after.audits, before.audits + 1);
  });

  await t.test("claves distintas en paralelo: lotes independientes, sin colisiones de numeración ni identidad", async () => {
    as(SA);
    const rs = await prod(() => Promise.all(Array.from({ length: 4 }, (_, i) => nb.createCommercialBatch({ ...input({ lines: [{ skuId: PH.id, quantity: 10 + i }] }), actorUserId: SA.userId }, db))));
    assert.ok(rs.every(r => r.status === "created"));
    assert.equal(new Set(rs.map(r => r.ref)).size, 4);
    for (const r of rs) {
      const serials = (await db.productUnit.findMany({ where: { batchId: r.batchId }, select: { serial: true }, orderBy: { serial: "asc" } })).map(u => u.serial);
      assert.deepEqual(serials, Array.from({ length: r.unitCount }, (_, i) => i + 1));
    }
  });

  await t.test("atomicidad: un fallo al final revierte lote, chapitas, unidades, solicitud y auditoría", async () => {
    as(SA);
    const before = await counts(), tags = await allTags();
    // Falla el último paso (registro de la solicitud) con un trigger temporal: no debe quedar nada.
    await db.$executeRawUnsafe(`CREATE FUNCTION e12_fail() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fallo simulado'; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER e12_fail BEFORE INSERT ON "ProductionBatchCreation" FOR EACH ROW EXECUTE FUNCTION e12_fail()`);
    try {
      const k = input();
      const r = await prod(() => act.createCommercialBatchAction(k));
      // El fallo fue interno: la acción no afirma «no se creó»; responde incierto y la consulta confirma que no existe.
      assert.match(err(r), /No se pudo confirmar el resultado/); assert.equal((r as { uncertain?: boolean }).uncertain, true);
      assert.equal(ok(await act.findCreationAction(k.requestKey)).creation, null);
      assert.deepEqual(await counts(), before); assert.equal(await allTags(), tags);
      await db.$executeRawUnsafe(`DROP TRIGGER e12_fail ON "ProductionBatchCreation"`);
      // El reintento con la MISMA clave tras el fallo crea el lote una sola vez.
      const again = ok(await prod(() => act.createCommercialBatchAction(k)));
      assert.equal(again.result.status, "created");
      assert.equal((await counts()).creations, before.creations + 1);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS e12_fail ON "ProductionBatchCreation"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS e12_fail()`);
    }
  });

  await t.test("SKU deshabilitado durante la creación: no se usa a medias", async () => {
    as(SA);
    const tmp = await sku("TMP", "CONFIRMED");
    await db.productSku.update({ where: { id: tmp.id }, data: { active: false } });
    const before = await counts();
    assert.match(err(await prod(() => act.createCommercialBatchAction(input({ lines: [{ skuId: tmp.id, quantity: 3 }] })))), /deshabilitado/);
    assert.deepEqual(await counts(), before);
  });

  await t.test("el registro de solicitudes es inmutable", async () => {
    const c = await db.productionBatchCreation.findFirstOrThrow({ where: { productionBatchId: main.batchId } });
    await assert.rejects(db.productionBatchCreation.update({ where: { id: c.id }, data: { label: "cambio" } }), /no se modifican/);
    await assert.rejects(db.productionBatchCreation.delete({ where: { id: c.id } }), /no se modifican/);
  });

  // ─── Escenarios críticos de interrupción ────────────────────────────────────────────────────────────────────
  const tagsOf = async (batchId: string) => (await db.$queryRaw<{ h: string }[]>`
    SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM "PetTag" t
    JOIN "ProductUnit" u ON u."petTagId" = t.id WHERE u."batchId" = ${batchId}`)[0].h;
  const withProd = async <T>(fn: () => Promise<T>) => { process.env.VERCEL_ENV = "production"; try { return await fn(); } finally { delete process.env.VERCEL_ENV; } };

  await t.test("doble clic simultáneo en el botón: un lote, un único archivo privado", async () => {
    as(SA);
    const before = await counts();
    const same = input({ lines: [{ skuId: PM.id, quantity: 7 }] });
    const [a, b] = await withProd(() => Promise.all([act.createCommercialBatchAction(same), act.createCommercialBatchAction(same)]));
    const rs = [ok(a).result, ok(b).result];
    assert.deepEqual(rs.map(r => r.status).sort(), ["already_created", "created"]);
    assert.equal(rs[0].batchId, rs[1].batchId);
    assert.equal(rs.filter(r => "privateFile" in r).length, 1, "el archivo privado se entrega una sola vez");
    const after = await counts();
    assert.equal(after.batches, before.batches + 1); assert.equal(after.creations, before.creations + 1); assert.equal(after.tags, before.tags + 7);
  });

  let lost: { batchId: string; ref: string; csv: string; key: string };
  await t.test("pérdida de conexión tras confirmar: el reintento recupera la referencia sin crear otro lote ni cambiar códigos", async () => {
    as(SA);
    const req = input({ label: `Interrumpido ${sfx}` });
    const first = ok(await withProd(() => act.createCommercialBatchAction(req))).result; // el navegador nunca recibe esta respuesta
    assert.equal(first.status, "created");
    const f = first as Extract<typeof first, { status: "created" }>;
    lost = { batchId: f.batchId, ref: f.ref, csv: f.privateFile.csv, key: req.requestKey };
    const before = await counts(), tags = await tagsOf(f.batchId);
    // 1) El navegador consulta por su clave: aparece el lote, con la entrega sin confirmar.
    const found = ok(await act.findCreationAction(req.requestKey)).creation!;
    assert.equal(found.ref, f.ref); assert.equal(found.delivered, false); assert.equal(found.privateFilename, `${f.ref}-codigos-PRIVADOS.csv`);
    assert.equal(found.label, req.label); assert.equal(found.unitCount, 100);
    // 2) El usuario vuelve a pulsar «Crear»: mismo lote, sin archivo privado, sin códigos nuevos.
    const again = ok(await withProd(() => act.createCommercialBatchAction(req))).result;
    assert.equal(again.status, "already_created"); assert.equal(again.ref, f.ref);
    assert.ok(!("privateFile" in again)); assert.equal((again as { delivered: boolean }).delivered, false);
    assert.deepEqual(await counts(), before);
    assert.equal(await tagsOf(f.batchId), tags, "los códigos (HMAC) del lote no cambian");
    // 3) Nada de lo devuelto en la recuperación contiene códigos privados.
    const privateCodes = (kit.parsePrivateCsv(f.privateFile.csv) as { rows: { activationCode: string }[] }).rows.map(r => r.activationCode);
    const dump = JSON.stringify([found, again, await nb.listRecentCreations(50, db), await db.productionBatchCreation.findMany()]);
    assert.ok(privateCodes.every(c => !dump.includes(c)));
    // 4) Solo queda la huella del archivo, igual a la de sus bytes exactos.
    const c = await db.productionBatchCreation.findUniqueOrThrow({ where: { productionBatchId: f.batchId } });
    assert.equal(c.privateFileSha256, createHash("sha256").update(f.privateFile.csv.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\n+$/, ""), "utf8").digest("hex"));
    assert.equal(f.privateFile.sha256, c.privateFileSha256);
  });

  await t.test("recarga del navegador durante la operación: la consulta no ve un lote a medias y el reenvío espera y no duplica", async () => {
    as(SA);
    const req = { ...input({ lines: [{ skuId: PH.id, quantity: 9 }] }), actorUserId: SA.userId };
    const before = await counts();
    let reached!: () => void, release!: () => void;
    const atHook = new Promise<void>(r => { reached = r; }), gate = new Promise<void>(r => { release = r; });
    process.env.VERCEL_ENV = "production";
    try {
      const p1 = nb.createCommercialBatch(req, db, { beforeCommit: async () => { reached(); await gate; } });
      await atHook; // la primera petición está dentro de su transacción, sin confirmar
      assert.equal(ok(await act.findCreationAction(req.requestKey)).creation, null, "nada visible antes de confirmar");
      assert.equal((await counts()).batches, before.batches, "sin lotes a medias visibles");
      let settled = false;
      const p2 = nb.createCommercialBatch(req, db).then(r => { settled = true; return r; }); // la página recargada reenvía
      await new Promise(r => setTimeout(r, 400));
      assert.equal(settled, false, "el reenvío espera a la primera petición");
      release();
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.equal(r1.status, "created"); assert.equal(r2.status, "already_created"); assert.equal(r1.batchId, r2.batchId);
    } finally { delete process.env.VERCEL_ENV; release?.(); }
    assert.equal(ok(await act.findCreationAction(req.requestKey)).creation!.unitCount, 9);
    const after = await counts();
    assert.equal(after.batches, before.batches + 1); assert.equal(after.creations, before.creations + 1); assert.equal(after.audits, before.audits + 1);
    // Si tras recargar se envían datos distintos con la misma clave, se rechaza sin cambios.
    assert.match(err(await withProd(() => act.createCommercialBatchAction({ ...req, label: "Otro" }))), /otro lote con datos distintos/);
    assert.deepEqual(await counts(), after);
  });

  await t.test("SKU no confirmado: rechazo explícito, sin identidades creadas", async () => {
    as(SA);
    const before = await counts();
    assert.match(err(await withProd(() => act.createCommercialBatchAction(input({ lines: [{ skuId: PM.id, quantity: 5 }, { skuId: REF.id, quantity: 5 }] })))),
      new RegExp(`${REF.sku} todavía no tiene su ficha confirmada`));
    assert.deepEqual(await counts(), before);
  });

  await t.test("fallo entre las identidades Pet y el registro en Core: no queda ninguna identidad; el reintento crea un solo lote", async () => {
    as(SA);
    const req = { ...input({ lines: [{ skuId: PM.id, quantity: 12 }] }), actorUserId: SA.userId };
    const before = await counts(), tags = await allTags();
    // (a) Falla justo después de crear PetTagBatch + PetTag, antes de registrar el lote en Core.
    await assert.rejects(withProd(() => nb.createCommercialBatch(req, db, { afterIdentities: async () => { throw new Error("corte simulado"); } })), /corte simulado/);
    assert.deepEqual(await counts(), before); assert.equal(await allTags(), tags);
    // (b) Falla la base al insertar el lote de Core (a mitad del registro).
    await db.$executeRawUnsafe(`CREATE FUNCTION e12_fail_pb() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'fallo simulado en Core'; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER e12_fail_pb BEFORE INSERT ON "ProductionBatch" FOR EACH ROW EXECUTE FUNCTION e12_fail_pb()`);
    try {
      const rr = await withProd(() => act.createCommercialBatchAction(req));
      assert.match(err(rr), /No se pudo confirmar el resultado/); assert.equal((rr as { uncertain?: boolean }).uncertain, true);
      assert.deepEqual(await counts(), before); assert.equal(await allTags(), tags);
      assert.equal(ok(await act.findCreationAction(req.requestKey)).creation, null);
    } finally {
      await db.$executeRawUnsafe(`DROP TRIGGER IF EXISTS e12_fail_pb ON "ProductionBatch"`);
      await db.$executeRawUnsafe(`DROP FUNCTION IF EXISTS e12_fail_pb()`);
    }
    // (c) Reintento con la misma clave: un solo lote.
    const r = await withProd(() => nb.createCommercialBatch(req, db));
    assert.equal(r.status, "created");
    const after = await counts();
    assert.equal(after.batches, before.batches + 1); assert.equal(after.tags, before.tags + 12); assert.equal(after.creations, before.creations + 1);
  });

  await t.test("verificación del archivo privado recuperado: solo por huella, auditada una vez, sin regenerar nada", async () => {
    const pf = require("../../lib/production/private-file") as typeof import("../../lib/production/private-file");
    const sha = (txt: string) => createHash("sha256").update(pf.normalizePrivateFileText(txt), "utf8").digest("hex");
    const audits = () => db.adminAuditLog.count({ where: { action: nb.PRIVATE_FILE_CONFIRMED, entityId: lost.batchId } });
    const tags = await tagsOf(lost.batchId);
    for (const who of [null, OWNER]) { as(who); assert.equal(err(await act.confirmPrivateFileAction({ batchId: lost.batchId, fileSha256: sha(lost.csv) })), "Permisos insuficientes."); }
    as(SA);
    // Archivo con un código alterado, con una fila menos o de otro lote: rechazo.
    const lines = lost.csv.split("\r\n"), last = lines.findLastIndex(l => l.startsWith(lost.ref));
    const altered = [...lines]; altered[last] = altered[last].replace(/,([A-Z0-9]{4})/, (_m, g: string) => "," + (g[0] === "A" ? "B" : "A") + g.slice(1));
    assert.notEqual(altered[last], lines[last]);
    assert.match(err(await act.confirmPrivateFileAction({ batchId: lost.batchId, fileSha256: sha(altered.join("\r\n")) })), /no es el archivo privado original/);
    assert.match(err(await act.confirmPrivateFileAction({ batchId: lost.batchId, fileSha256: sha(lines.filter((_l, i) => i !== last).join("\r\n")) })), /no es el archivo privado original/);
    assert.match(err(await act.confirmPrivateFileAction({ batchId: lost.batchId, fileSha256: main.privateFile.sha256 })), /no es el archivo privado original/);
    assert.match(err(await act.confirmPrivateFileAction({ batchId: lost.batchId, fileSha256: "xyz" })), /Huella del archivo inválida/);
    assert.match(err(await act.confirmPrivateFileAction({ batchId: "x'; DROP", fileSha256: sha(lost.csv) })), /Solicitud inválida/);
    const imported = await db.productionBatch.findFirstOrThrow({ where: { petTagBatchId: existing.batchId } });
    assert.match(err(await act.confirmPrivateFileAction({ batchId: imported.id, fileSha256: sha(lost.csv) })), /no fue creado con el asistente/);
    assert.equal(await audits(), 0);
    // La misma huella aunque el navegador o el sistema quiten la BOM o conviertan los finales de línea al guardar.
    assert.equal(sha(lost.csv.replace(/^\uFEFF/, "")), sha(lost.csv)); assert.equal(sha(lost.csv.replace(/\r\n/g, "\n")), sha(lost.csv));
    // Archivo original encontrado: 5 confirmaciones simultáneas → una sola auditoría.
    const rs = await Promise.all(Array.from({ length: 5 }, () => act.confirmPrivateFileAction({ batchId: lost.batchId, fileSha256: sha(lost.csv) })));
    assert.ok(rs.every(r => r.ok));
    assert.equal(rs.filter(r => r.ok && !r.alreadyConfirmed).length, 1);
    assert.equal(await audits(), 1);
    assert.equal(ok(await act.findCreationAction(lost.key)).creation!.delivered, true);
    assert.ok((await nb.listRecentCreations(50, db)).find(c => c.batchId === lost.batchId)!.delivered);
    assert.equal((await nb.getBatchCreation(main.batchId, db))!.delivered, false);
    assert.equal(await tagsOf(lost.batchId), tags, "verificar no cambia códigos");
    const meta = JSON.parse((await db.adminAuditLog.findFirstOrThrow({ where: { action: nb.PRIVATE_FILE_CONFIRMED, entityId: lost.batchId } })).metadata ?? "{}");
    assert.deepEqual(meta, { ref: lost.ref, method: "local-file-sha256" });
  });

  await t.test("error posterior al commit: la acción informa el lote creado (nunca «no se creó»)", async () => {
    as(SA);
    const before = await counts();
    revalidateFails = true;
    let r;
    try { r = await withProd(() => act.createCommercialBatchAction(input({ lines: [{ skuId: PH.id, quantity: 4 }] }))); }
    finally { revalidateFails = false; }
    const res = ok(r).result;
    assert.equal(res.status, "created"); assert.ok("privateFile" in res && res.privateFile.count === 4);
    const after = await counts();
    assert.equal(after.batches, before.batches + 1); assert.equal(after.creations, before.creations + 1);
  });

  await t.test("verificación: un cambio real de códigos la invalida y la normalización no oculta cambios de contenido", async () => {
    as(SA);
    const pf = require("../../lib/production/private-file") as typeof import("../../lib/production/private-file");
    const sha = (txt: string) => createHash("sha256").update(pf.normalizePrivateFileText(txt), "utf8").digest("hex");
    const created = ok(await withProd(() => act.createCommercialBatchAction(input({ lines: [{ skuId: PM.id, quantity: 6 }] })))).result as Extract<import("../../lib/production/new-batch").NewBatchResult, { status: "created" }>;
    const csv = created.privateFile.csv, lines = csv.split("\r\n");
    const rows = lines.map((l, i) => ({ l, i })).filter(x => x.l.startsWith(created.ref));
    assert.equal(rows.length, 6);
    const cells = (l: string) => l.split(",");
    const withLine = (i: number, l: string) => lines.map((x, j) => j === i ? l : x).join("\r\n");
    const r0 = rows[0], c0 = cells(r0.l), code = c0[3];
    const flip = (ch: string) => (ch === "A" ? "B" : "A");
    const swapped = (() => { const a = cells(rows[0].l), b = cells(rows[1].l); [a[3], b[3]] = [b[3], a[3]];
      return lines.map((x, j) => j === rows[0].i ? a.join(",") : j === rows[1].i ? b.join(",") : x).join("\r\n"); })();
    const variants: Record<string, string> = {
      "un carácter de un código privado": withLine(r0.i, [...c0.slice(0, 3), flip(code[0]) + code.slice(1), ...c0.slice(4)].join(",")),
      "código privado en minúsculas": withLine(r0.i, [...c0.slice(0, 3), code.toLowerCase(), ...c0.slice(4)].join(",")),
      "códigos privados intercambiados entre dos chapitas": swapped,
      "un carácter del código público": withLine(r0.i, [c0[0], c0[1], flip(c0[2][0]) + c0[2].slice(1), ...c0.slice(3)].join(",")),
      "fila eliminada": lines.filter((_x, j) => j !== rows[5].i).join("\r\n"),
      "fila duplicada": [...lines.slice(0, rows[5].i + 1), rows[5].l, ...lines.slice(rows[5].i + 1)].join("\r\n"),
      "filas reordenadas": lines.map((x, j) => j === rows[0].i ? rows[1].l : j === rows[1].i ? rows[0].l : x).join("\r\n"),
      "espacio agregado dentro de una fila": withLine(r0.i, r0.l.replace(",", ", ")),
      "espacio al final de una fila": withLine(r0.i, r0.l + " "),
      "línea de aviso eliminada": lines.filter(x => !x.includes("# CONFIDENCIAL")).join("\r\n"),
      "encabezado modificado": csv.replace("codigo_privado", "codigo"),
      "texto extra al final": csv + "x",
      "línea en blanco intermedia": withLine(r0.i, r0.l + "\r\n"),
    };
    const original = sha(csv);
    for (const [name, v] of Object.entries(variants)) {
      assert.notEqual(v, csv, name);
      assert.notEqual(sha(v), original, `la normalización ocultó: ${name}`);
      assert.match(err(await act.confirmPrivateFileAction({ batchId: created.batchId, fileSha256: sha(v) })), /no es el archivo privado original/, name);
    }
    // Solo se toleran diferencias de transporte: BOM, finales de línea (CRLF/LF/CR) y saltos de línea finales.
    for (const v of [csv.replace(/^﻿/, ""), csv.replace(/\r\n/g, "\n"), csv.replace(/\r\n/g, "\r"), csv + "\r\n\r\n", csv.replace(/\r\n$/, "")])
      assert.equal(sha(v), original);
    assert.equal(await db.adminAuditLog.count({ where: { action: nb.PRIVATE_FILE_CONFIRMED, entityId: created.batchId } }), 0);
    ok(await act.confirmPrivateFileAction({ batchId: created.batchId, fileSha256: original }));
  });

  await t.test("fabricación bloqueada en el servidor hasta verificar el archivo privado (solo lotes del asistente)", async () => {
    as(SA);
    const pf = require("../../lib/production/private-file") as typeof import("../../lib/production/private-file");
    const sha = (txt: string) => createHash("sha256").update(pf.normalizePrivateFileText(txt), "utf8").digest("hex");
    const pb = await db.productionBatch.findUniqueOrThrow({ where: { id: main.batchId } });
    const aTag = await db.petTag.findFirstOrThrow({ where: { batchId: pb.petTagBatchId! } });
    const blockedRe = new RegExp(`Fabricación bloqueada: el lote ${main.ref}`);
    // Sin verificar: orden, manifiesto, CSV público y QR por chapita bloqueados (acceso directo a las acciones).
    assert.match(err(await ida.orderSnapshotAction(main.batchId)), blockedRe);
    assert.match(err(await ida.regenerateManifestAction(main.batchId)), blockedRe);
    assert.match(err(await masc.exportBatch(pb.petTagBatchId!)), blockedRe);
    assert.match(err(await masc.downloadTagQr(aTag.id)), blockedRe);
    // Lote histórico/importado (sin registro del asistente): sin cambios, sin confirmación.
    const imported = await db.productionBatch.findFirstOrThrow({ where: { petTagBatchId: existing.batchId } });
    ok(await ida.orderSnapshotAction(imported.id)); ok(await ida.regenerateManifestAction(imported.id));
    ok(await masc.exportBatch(existing.batchId));
    ok(await masc.downloadTagQr((await db.petTag.findFirstOrThrow({ where: { batchId: existing.batchId } })).id));
    // Tras verificar el archivo original guardado: continuación normal.
    ok(await act.confirmPrivateFileAction({ batchId: main.batchId, fileSha256: sha(main.privateFile.csv) }));
    const snap = ok(await ida.orderSnapshotAction(main.batchId));
    assert.equal(snap.snapshot.batch.ref, main.ref);
    assert.equal(ok(await ida.regenerateManifestAction(main.batchId)).manifest.sha256, main.manifestSha256);
    ok(await masc.exportBatch(pb.petTagBatchId!)); ok(await masc.downloadTagQr(aTag.id));
  });

  await t.test("lotes comerciales existentes: intactos", async () => {
    const created = (await db.productionBatchCreation.findMany({ include: { productionBatch: true } })).map(c => c.productionBatch.petTagBatchId!);
    // Cada chapita que existía antes y no pertenece a un lote creado por el asistente: idéntica fila por fila.
    const now = await db.$queryRaw<{ id: string; r: string }[]>`SELECT t.id, t::text AS r FROM "PetTag" t WHERE NOT (t."batchId" = ANY(${created}::text[]))`;
    assert.equal(now.filter(x => !rowsBefore.has(x.id)).length, 0, "chapitas nuevas fuera de los lotes creados");
    assert.equal(now.filter(x => rowsBefore.get(x.id) !== x.r).length, 0, "chapitas existentes modificadas");
    assert.ok(now.length >= 3);
    const pbNow = await db.$queryRaw<{ id: string; r: string }[]>`SELECT b.id, b::text AS r FROM "ProductionBatch" b WHERE b."petTagBatchId" <> ALL(${created}::text[])`;
    assert.ok(pbNow.length >= 1 && pbNow.every(x => pbBefore.get(x.id) === x.r), "lotes de Core existentes modificados");
    assert.equal((await db.petTag.findUniqueOrThrow({ where: { publicCode: existing.codes[0].publicCode } })).status, "ACTIVE");
  });

  await t.test("medición: lote de 1 000 unidades (máximo)", async () => {
    as(SA);
    const t0 = Date.now();
    const r = await prod(() => nb.createCommercialBatch({ ...input({ lines: [{ skuId: PM.id, quantity: 500 }, { skuId: PH.id, quantity: 500 }] }), actorUserId: SA.userId }, db));
    const ms = Date.now() - t0;
    assert.equal(r.status, "created"); assert.equal(r.unitCount, 1000);
    console.log(`[E1.2] lote de 1000 unidades creado en ${ms} ms`);
    assert.ok(ms < 60_000);
  });
});
