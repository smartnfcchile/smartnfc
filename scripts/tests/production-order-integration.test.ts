import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { decodeQr, readPdf, rebuild } from "./helpers/pdf-qr";

// SmartNFC Core · P2b — orden de fabricación sobre una base PostgreSQL DESECHABLE: instantánea de solo lectura,
// elegibilidad real (retiro, SKU deshabilitado, sin SKU), contraste tras cambios posteriores a la emisión y permisos.
// Datos 100 % ficticios. Se verifica también la conexión EFECTIVA (base "disposable" en loopback).
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("Core P2b: orden de fabricación sobre la base", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  delete process.env.VERCEL_ENV;
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const catalog = require("../../lib/production/catalog") as typeof import("../../lib/production/catalog");
  const mo = require("../../lib/production/manufacturing-order") as typeof import("../../lib/production/manufacturing-order");
  const { renderOrderPdf } = require("../../lib/production/order-pdf") as typeof import("../../lib/production/order-pdf");
  const actions = require("../../app/superadmin/produccion/identity-actions") as typeof import("../../app/superadmin/produccion/identity-actions");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Core P2b ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `core-p2b-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: { userId: string; companyId: string } | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };

  /** Lote comercial ficticio registrado con el pipeline real P2a → P1. */
  const registered = async (quantity: number) => {
    const prev = process.env.VERCEL_ENV; process.env.VERCEL_ENV = "production";
    let created: Awaited<ReturnType<typeof repo.createTagBatchWithId>>;
    try { created = await repo.createTagBatchWithId({ label: `Core P2b ${sfx} ${randomUUID().slice(0, 4)}`, quantity, kind: "COMMERCIAL" }, db); }
    finally { if (prev === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = prev; }
    const parsed = pm.parsePetPublicCsv((await inv.exportBatchPublic(created.batchId, db)).csv);
    assert.ok(parsed.ok);
    const m = await pm.createManifest(parsed.value);
    const r = await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    return { petBatchId: created.batchId, batchId: r.batchId, m };
  };
  const skuId = async (code: string) => (await db.productSku.findUniqueOrThrow({ where: { sku: code } })).id;
  /** Asigna SKU con la lógica auditada de P1 (vista previa → token → aplicación). */
  const assign = async (batchId: string, serials: number[], code: string | null) => {
    const target = code ? await skuId(code) : null;
    const p = await core.previewSkuAssignment(batchId, { mode: "serials", serials }, target, db);
    await core.applySkuAssignment({ batchId, selection: { mode: "serials", serials }, targetSkuId: target, token: p.token, actorUserId: SA.userId }, db);
  };
  const DEMO = ["PET-STD-PM", "PET-STD-PH", "PET-STD-GM", "PET-STD-GH"], PRE = ["PET-PRE-PM", "PET-PRE-PH", "PET-PRE-GM", "PET-PRE-GH"];
  const demoSku = (serial: number) => (Math.floor((serial - 1) / 10) % 10 < 8 ? DEMO : PRE)[(serial - 1) % 4];
  const distribute = async (batchId: string, count: number) => {
    const groups = new Map<string, number[]>();
    for (let s = 1; s <= count; s++) groups.set(demoSku(s), [...(groups.get(demoSku(s)) ?? []), s]);
    for (const [code, list] of groups) await assign(batchId, list, code);
  };
  const petTagHash = async () => (await db.$queryRaw<{ h: string }[]>`SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t.id), '')) AS h FROM "PetTag" t`)[0].h;
  const coreHash = async () => (await db.$queryRaw<{ h: string }[]>`SELECT md5(concat((SELECT string_agg(u::text, '|' ORDER BY u.id) FROM "ProductUnit" u), (SELECT string_agg(b::text, '|' ORDER BY b.id) FROM "ProductionBatch" b), (SELECT string_agg(s::text, '|' ORDER BY s.id) FROM "ProductSku" s))) AS h`)[0].h;
  const auditCount = () => db.adminAuditLog.count();
  const build = (snapshot: import("../../lib/production/manufacturing-order").OrderSnapshot, extra: Partial<Parameters<typeof mo.buildOrder>[0]> = {}) =>
    mo.buildOrder({ snapshot, selection: { selection: { scope: "all" } }, print: mo.DEFAULT_PRINT, qrMmBySku: { "PET-STD-GM": 16, "PET-STD-GH": 16 }, issuedAt: new Date().toISOString(), ...extra });

  const A = await registered(100);
  await distribute(A.batchId, 100);

  await t.test("instantánea: solo lectura, sin datos privados, manifiesto verificado, entorno DEMO", async () => {
    const [pt, ch, au] = [await petTagHash(), await coreHash(), await auditCount()];
    const snap = (await core.getOrderSnapshot(A.batchId, db))!;
    assert.equal(await petTagHash(), pt); assert.equal(await coreHash(), ch); assert.equal(await auditCount(), au, "leer no escribe ni audita");
    assert.equal(snap.demo, true, "fuera de producción toda orden es DEMO");
    assert.equal(snap.batch.manifestMatches, true);
    assert.equal(snap.batch.manifestSha256, A.m.sha256);
    assert.equal(snap.units.length, 100);
    assert.deepEqual(snap.units.map(u => [u.serial, u.publicCode]), A.m.units.map(u => [u.serial, u.publicCode]));
    const json = JSON.stringify(snap);
    assert.doesNotMatch(json, /privateCode|activation|codeHash|pepper|email|companyId|ownerUserId/i, "sin códigos privados ni datos personales");
    assert.equal(await core.getOrderSnapshot("no-existe", db), null);
  });

  let frozenText = "", frozenSha = "";
  await t.test("orden de 100 con 8 SKU no correlativos: coincide con la base; QR decodificados; numeración intacta", async () => {
    const snap = (await core.getOrderSnapshot(A.batchId, db))!;
    const { order } = await build(snap);
    assert.deepEqual(order.skus.map(s => `${s.sku}:${s.quantity}`), ["PET-PRE-GH:5", "PET-PRE-GM:5", "PET-PRE-PH:5", "PET-PRE-PM:5", "PET-STD-GH:20", "PET-STD-GM:20", "PET-STD-PH:20", "PET-STD-PM:20"]);
    const dbUnits = await db.productUnit.findMany({ where: { batchId: A.batchId }, include: { sku: true, petTag: { select: { publicCode: true } } } });
    const bySerial = new Map(dbUnits.map(u => [u.serial, u]));
    for (const u of order.units) { const d = bySerial.get(u.serial)!; assert.equal(d.petTag!.publicCode, u.publicCode); assert.equal(d.sku!.sku, u.sku); }
    const pdf = await renderOrderPdf(order);
    const decoded = readPdf(pdf.bytes).pages.flatMap(p => p.groups.filter(g => g.k === 1).map(g => { const r = rebuild(g.rects); return decodeQr(r.size, r.grid).text; }));
    assert.deepEqual(decoded, order.units.map(u => u.qrUrl));
    frozenText = mo.serializeOrder(order); frozenSha = order.sha256;
    const regen = await core.regenerateManifest(A.batchId, db);
    assert.equal(regen.sha256, A.m.sha256, "emitir una orden no altera la huella del manifiesto");
  });

  await t.test("exclusiones reales: retirada, sin SKU y SKU deshabilitado; nunca entran a la orden", async () => {
    const tag = await db.productUnit.findFirstOrThrow({ where: { batchId: A.batchId, serial: 99 } });
    await inv.retireUnassignedTag(tag.petTagId!, SA.userId, "Prueba P2b", db);
    await assign(A.batchId, [98], null);
    const pre = await skuId("PET-PRE-GM");
    await catalog.setSkuActive(pre, false, SA.userId, db);
    try {
      const snap = (await core.getOrderSnapshot(A.batchId, db))!;
      const ev = mo.evaluateSelection(snap, { selection: { scope: "all" } });
      assert.deepEqual(Object.fromEntries(ev.excluded.map(x => [x.reason, x.serials])), { RETIRED: "99", NO_SKU: "98", SKU_DISABLED: "83, 87, 91, 95" });
      const { order } = await build(snap);
      assert.equal(order.totalUnits, 94);
      assert.ok(!order.units.some(u => [83, 87, 91, 95, 98, 99].includes(u.serial)));
      // La orden congelada antes de estos cambios queda desactualizada y lo informa, sin modificarse.
      const parsed = await mo.parseOrder(frozenText, { approvedSha256: frozenSha, expectedRef: snap.batch.ref });
      assert.ok(parsed.ok);
      const cmp = mo.compareOrderWithSnapshot(parsed.order, snap);
      const msgs = cmp.errors.map(e => e.message).join("\n");
      assert.match(msgs, /Unidad 99: ya no es elegible \(Retirada/);
      assert.match(msgs, /Unidad 98: SKU en la orden PET-PRE-PH, actualmente sin SKU/);
      assert.match(msgs, /Unidad 83: ya no es elegible \(SKU deshabilitado/);
      assert.equal(mo.serializeOrder(parsed.order), frozenText);
    } finally { await catalog.setSkuActive(pre, true, SA.userId, db); }
  });

  await t.test("corrección de SKU posterior a la emisión: la orden queda desactualizada; una nueva revisión la reemplaza", async () => {
    const snap0 = (await core.getOrderSnapshot(A.batchId, db))!;
    const { order: before } = await build(snap0, { selection: { selection: { scope: "serials", serials: [1, 2, 3, 4, 5, 6, 7, 8] } } });
    await assign(A.batchId, [7], "PET-STD-PH");
    const snap1 = (await core.getOrderSnapshot(A.batchId, db))!;
    const cmp = mo.compareOrderWithSnapshot(before, snap1);
    assert.deepEqual(cmp.errors.map(e => e.message), ["Unidad 7: SKU en la orden PET-STD-GM, actualmente PET-STD-PH."]);
    const { order: after } = await build(snap1, { selection: { selection: { scope: "serials", serials: [1, 2, 3, 4, 5, 6, 7, 8] } }, revision: 2 });
    assert.notEqual(after.sha256, before.sha256);
    assert.equal(after.units.find(u => u.serial === 7)!.sku, "PET-STD-PH");
    assert.deepEqual(mo.compareOrderWithSnapshot(after, snap1).errors, []);
  });

  await t.test("cambio físico de un SKU (dimensiones, material, chip): advertencia destacada, separada de cambios descriptivos", async () => {
    const code = `PET-T2B-${sfx.toUpperCase().replace(/[^A-Z0-9]/g, "A")}`;
    const base = { sku: code, line: "PET", name: "Modelo P2b", attributes: { tier: "STD" }, widthMm: "28", heightMm: "28", material: null, chipModel: null, specStatus: "REFERENCE" };
    const created = await catalog.createSku(base, SA.userId, db);
    await assign(A.batchId, [1, 2], code);
    const { order } = await build((await core.getOrderSnapshot(A.batchId, db))!, { selection: { selection: { scope: "all" }, skus: [code] } });
    await catalog.updateSku(created.id, { ...base, name: "Modelo P2b renombrado", material: "Acero (referencial)", widthMm: "29" }, SA.userId, db);
    const cmp = mo.compareOrderWithSnapshot(order, (await core.getOrderSnapshot(A.batchId, db))!);
    assert.deepEqual(cmp.errors, []);
    assert.equal(cmp.physical.length, 1); assert.match(cmp.physical[0].message, /cambio FÍSICO.*ancho \(mm\): 28 → 29.*material: pendiente → Acero/);
    assert.equal(cmp.warnings.length, 1); assert.match(cmp.warnings[0].message, /descriptivo.*nombre/);
  });

  await t.test("permisos: la instantánea solo para SUPERADMIN; identificadores inválidos rechazados", async () => {
    const DENY = { ok: false, error: "Permisos insuficientes." };
    for (const who of [null, OWNER]) { as(who); assert.deepEqual(await actions.orderSnapshotAction(A.batchId), DENY); }
    as(SA);
    const ok = await actions.orderSnapshotAction(A.batchId);
    assert.ok(ok.ok && ok.snapshot.units.length === 100);
    for (const bad of ["x'; DROP TABLE", "", "../../etc"]) assert.equal((await actions.orderSnapshotAction(bad)).ok, false);
    assert.deepEqual(await actions.orderSnapshotAction("no-existe"), { ok: false, error: "Lote de fabricación no encontrado.", issues: [] });
  });

  await t.test("lotes grandes: 500 y 1.000 unidades (instantánea, orden y PDF)", async () => {
    for (const n of [500, 1000]) {
      const L = await registered(n);
      await distribute(L.batchId, n);
      const t0 = performance.now();
      const snap = (await core.getOrderSnapshot(L.batchId, db))!;
      const t1 = performance.now();
      const { order } = await build(snap);
      const t2 = performance.now();
      const pdf = await renderOrderPdf(order);
      const t3 = performance.now();
      assert.equal(order.totalUnits, n);
      console.log(`[medición] ${n} unidades desde la base: instantánea ${(t1 - t0).toFixed(0)} ms · orden ${(t2 - t1).toFixed(0)} ms · PDF ${(t3 - t2).toFixed(0)} ms, ${pdf.pages} páginas, ${(pdf.bytes.length / 1024).toFixed(0)} KB`);
    }
  });
  await db.$disconnect();
});
