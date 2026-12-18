import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

// SmartNFC Core · E1.9 — retiro definitivo de un lote registrado en Core (p. ej., archivo privado perdido) sobre PostgreSQL
// DESECHABLE: vista previa, bloqueos, confirmaciones, todo o nada, idempotencia, carreras, efecto en órdenes, estación,
// conciliación, tarjetas y activación, y ausencia de regeneración de códigos. Lecturas NFC construidas. Datos 100 % ficticios.
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("E1.9: retiro de un lote Core", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  process.env.VERCEL_ENV = "production";
  process.env.CORE_ALLOW_LAB_CARD_KEYS = "1";
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => { throw new Error("caché no disponible"); } };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const st = require("../../lib/production/station") as typeof import("../../lib/production/station");
  const rc = require("../../lib/production/reconcile") as typeof import("../../lib/production/reconcile");
  const ac = require("../../lib/production/activation-card") as typeof import("../../lib/production/activation-card");
  const kit = require("../../lib/production/card-kit") as typeof import("../../lib/production/card-kit");
  const nb = require("../../lib/production/new-batch") as typeof import("../../lib/production/new-batch");
  const mo = require("../../lib/production/manufacturing-order") as typeof import("../../lib/production/manufacturing-order");
  const rules = require("../../lib/production/order-rules") as typeof import("../../lib/production/order-rules");
  const ord = require("../../lib/production/orders") as typeof import("../../lib/production/orders");
  const rt = require("../../lib/production/retire-batch") as typeof import("../../lib/production/retire-batch");
  const state = require("../../lib/production/batch-retired") as typeof import("../../lib/production/batch-retired");
  const act = require("../../app/superadmin/produccion/batch-actions") as typeof import("../../app/superadmin/produccion/batch-actions");
  type Input = import("../../lib/production/retire-rules").CoreRetireInput;

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Retiro Core ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `retiro-core-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION");
  const as = (u: typeof SA | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const actorUserId = SA.userId;
  const sku = await db.productSku.create({ data: { sku: `FICTR-${sfx}`.toUpperCase(), name: "Modelo ficticio", line: "PET", widthMm: 30, heightMm: 30, material: "Material ficticio", chipModel: "Chip ficticio", specStatus: "CONFIRMED", attributes: {} } });
  const secrets: string[] = [];
  const lot = async (quantity: number, confirm = true) => {
    const r = await nb.createCommercialBatch({ line: "PET", label: `Lote ficticio ${sfx} ${randomUUID().slice(0, 4)}`, lines: [{ skuId: sku.id, quantity }], requestKey: randomUUID(), actorUserId }, db);
    assert.ok(r.status === "created");
    if (confirm) await nb.confirmPrivateFile({ batchId: r.batchId, fileSha256: r.privateFile.sha256, actorUserId }, db);
    const codes = r.privateFile.csv.split(/\r?\n/).filter(l => l.startsWith(r.ref)).map(l => l.split(",")).map(c => ({ publicCode: c[2], activationCode: c[3] }));
    const b = await db.productionBatch.findUniqueOrThrow({ where: { id: r.batchId } });
    secrets.push(...codes.map(c => c.activationCode));
    const units = (await db.productUnit.findMany({ where: { batchId: r.batchId }, orderBy: { serial: "asc" }, select: { id: true, serial: true, petTagId: true, petTag: { select: { publicCode: true } } } }))
      .map(u => ({ id: u.id, serial: u.serial, tagId: u.petTagId!, code: u.petTag!.publicCode, secret: codes.find(c => c.publicCode === u.petTag!.publicCode)!.activationCode, uid: "" }));
    return { batchId: r.batchId, ref: r.ref, petBatchId: b.petTagBatchId!, origin: b.manifestOrigin, sha: b.manifestSha256, units };
  };
  type L = Awaited<ReturnType<typeof lot>>;
  const input = (l: L, o: Partial<Input> = {}): Input => ({ batchId: l.batchId, confirmRef: l.ref, confirmCount: l.units.length, cause: "PRIVATE_FILE_LOST", reason: "Archivo privado perdido (ficticio)",
    searched: true, notExposed: true, pieces: "", noneDelivered: false, confirmPartial: false, understood: true, ...o });
  const retire = (l: L, o: Partial<Input> = {}) => rt.retireCoreBatch({ ...input(l, o), actorUserId }, db);
  const fails = async (p: Promise<unknown>, re: RegExp) => {
    const e = await p.then(() => null, x => x as Error & { issues?: { message: string }[] });
    assert.ok(e, `debía rechazarse: ${re}`); assert.match(`${e.message} ${(e.issues ?? []).map(i => i.message).join(" ")}`, re);
  };
  /** Huella de todo lo que el retiro podría tocar en un lote. */
  const snap = async (l: L) => (await db.$queryRaw<{ h: string }[]>`SELECT md5(concat(
    (SELECT string_agg(t::text, '|' ORDER BY t.id) FROM "PetTag" t WHERE t."batchId" = ${l.petBatchId}),
    (SELECT string_agg(u::text, '|' ORDER BY u.id) FROM "ProductUnit" u WHERE u."batchId" = ${l.batchId}),
    (SELECT b::text FROM "ProductionBatch" b WHERE b.id = ${l.batchId}),
    (SELECT count(*)::text FROM "AdminAuditLog" a WHERE a."entityId" IN (${l.batchId}, ${l.petBatchId})))) AS h`)[0].h;
  const unchanged = async (l: L, p: () => Promise<unknown>, re: RegExp) => { const b = await snap(l); await fails(p(), re); assert.equal(await snap(l), b, "un rechazo no cambia nada"); };
  const statuses = async (l: L): Promise<Record<string, number>> => { const r = await db.petTag.groupBy({ by: ["status"], where: { batchId: l.petBatchId }, _count: { _all: true } }); return Object.fromEntries(r.map(x => [x.status, x._count._all])); };
  const issue = async (l: L, serials: number[] | null = null) => {
    const s = (await core.getOrderSnapshot(l.batchId, db))!; const selection = { selection: serials ? { scope: "serials" as const, serials } : { scope: "all" as const } }; const qr = { [sku.sku]: 14 };
    return ord.issueOrder({ batchId: l.batchId, requestKey: randomUUID(), selection, print: mo.DEFAULT_PRINT, qrMmBySku: qr, supplier: "Taller ficticio", notes: null,
      reviewed: await rules.reviewToken(s, mo.evaluateSelection(s, selection), qr), actorUserId }, db);
  };
  const claim = async (l: L, n: number) => repo.claimTag(await mk(`tutor-${randomUUID().slice(0, 6)}`, "COMPANY_OWNER", "PERSONAL"), { publicCode: l.units[n].code, activationCode: l.units[n].secret, newPet: { name: "Ficticia", species: "Perro" } }, db);
  const reading = (uid: string, url?: string) => ({ ok: true as const, uid, records: url ? [{ recordType: "url", data: url }] : [] });
  let uidN = 0;
  const nfc = (l: L, n: number) => `${l.origin}/pet/${l.units[n].code}?s=nfc`, qrOf = (l: L, n: number) => `${l.origin}/pet/${l.units[n].code}?s=qr`;
  const openS = async (l: L) => (await st.openSession({ batchId: l.batchId, method: "WEB_NFC", deviceLabel: "Prueba", userAgent: null, actorUserId }, db)).sessionId;
  const ctx = (sid: string, x: { attemptId: string; seq: number }) => ({ sessionId: sid, attemptId: x.attemptId, requestId: randomUUID(), seq: x.seq, actorUserId });
  const approve = async (l: L, sid: string, n: number) => {
    const u = l.units[n]; u.uid = `04:${(++uidN).toString(16).padStart(2, "0")}:${sfx.slice(0, 2)}:${sfx.slice(2, 4)}:${sfx.slice(4, 6)}:${sfx.slice(6, 8)}:ee`;
    let x = await st.scanQr({ sessionId: sid, qrText: qrOf(l, n), requestId: randomUUID(), actorUserId }, db);
    x = await st.submitPreRead({ ...ctx(sid, x), reading: reading(u.uid) }, db); x = await st.authorizeWrite(ctx(sid, x), db);
    x = await st.reportWrite({ ...ctx(sid, x), ok: true, errorName: "" }, db); x = await st.confirmRemoval(ctx(sid, x), db);
    x = await st.submitPostRead({ ...ctx(sid, x), reading: reading(u.uid, nfc(l, n)) }, db); assert.equal(x.result, "APPROVED");
  };
  const KEY = kit.createCardKey("LAB", "pruebas de retiro").key;
  const cardCode = (l: L, n: number) => { const c = kit.deriveCardCode(KEY, l.units[n].secret, l.units[n].code, 1); secrets.push(c); return c; };
  const cards = async (l: L) => {
    const m = await ac.buildCardManifest({ kind: "INITIAL", derivation: { version: 2, keyId: KEY.keyId, keyPurpose: KEY.purpose }, batch: { ref: l.ref }, productionManifestSha256: l.sha, generatedAt: new Date().toISOString(),
      cards: await Promise.all(l.units.map(async (u, n) => ({ serial: u.serial, publicCode: u.code, cardSeq: 1, reconcileSha256: await ac.reconcileSha256(cardCode(l, n)) }))) });
    return rc.importCardManifest({ batchId: l.batchId, manifestText: ac.serializeCardManifest(m), approvedSha256: m.sha256, actorUserId, reason: null }, db);
  };
  const recScan = (sid: string, l: L, n: number) => rc.reconcileScanQr({ sessionId: sid, qrText: qrOf(l, n), requestId: randomUUID(), actorUserId }, db);
  const reconcile = async (l: L, sid: string, n: number) => {
    let x = await recScan(sid, l, n); if (x.result) return x;
    x = await rc.reconcileReadNfc({ ...ctx(sid, x), reading: reading(l.units[n].uid, nfc(l, n)) }, db); if (x.result) return x;
    return rc.reconcileScanCard({ ...ctx(sid, x), cardText: ac.cardQrText(cardCode(l, n)) }, db);
  };

  const WITNESS = await lot(3); // lote ajeno: debe quedar idéntico de principio a fin
  const witness0 = await snap(WITNESS);
  const A = await lot(20, false); // archivo privado nunca confirmado: el caso típico de pérdida

  await t.test("permisos y vista previa sin cambios; desde Mascotas sigue rechazado", async () => {
    for (const who of [null, OWNER]) {
      as(who);
      for (const r of [await act.previewRetireCoreBatchAction(A.batchId), await act.retireCoreBatchAction(input(A))]) { assert.equal(r.ok, false); assert.equal((r as { error: string }).error, "Permisos insuficientes."); }
    }
    as(SA);
    const before = await snap(A);
    const r = await act.previewRetireCoreBatchAction(A.batchId); assert.ok(r.ok);
    assert.deepEqual([r.preview.ref, r.preview.total, r.preview.toRetire, r.preview.needsPieces, r.preview.blockers, r.preview.warnings], [A.ref, 20, 20, false, [], []]);
    assert.equal(await snap(A), before);
    await fails(inv.retireBatch({ batchId: A.petBatchId, confirmRef: A.ref, confirmCount: 20, reason: "desde mascotas", actorUserId }, db), /se gestiona desde Producción/);
    await fails(rt.previewCoreBatchRetirement("noexiste", db), /no encontrado/);
  });

  await t.test("confirmaciones: todo rechazo deja el lote idéntico", async () => {
    const cases: [Partial<Input>, RegExp][] = [
      [{ confirmRef: A.ref.slice(0, -1) }, /referencia escrita/], [{ confirmRef: "" }, /referencia escrita/], [{ confirmCount: 19 }, /20 unidades/], [{ confirmCount: NaN }, /20 unidades/],
      [{ cause: "toString" as never }, /causa/], [{ reason: "corto" }, /motivo/], [{ reason: "x".repeat(301) }, /motivo/], [{ understood: false }, /definitivo/],
      [{ searched: false }, /todas sus copias/], [{ notExposed: false }, /archivo expuesto/], [{ reason: `El código era ${A.units[0].secret}` }, /código privado/i], [{ pieces: `Tarjeta ${A.units[0].secret} destruida` }, /código privado/i],
    ];
    for (const [o, re] of cases) await unchanged(A, () => retire(A, o), re);
  });

  await t.test("retiro por archivo perdido: terminal, sin regenerar códigos, auditado e idempotente en paralelo", async () => {
    const unitsBefore = await db.productUnit.findMany({ where: { batchId: A.batchId }, orderBy: { serial: "asc" } });
    const codesBefore = A.units.map(u => u.code).sort();
    const rs = await Promise.all([1, 2, 3, 4].map(() => act.retireCoreBatchAction(input(A, { confirmRef: ` ${A.ref.toLowerCase()} ` }))));
    for (const r of rs) assert.ok(r.ok, JSON.stringify(r));
    assert.deepEqual(rs.map(r => (r as { result: { retired: number } }).result.retired).sort((a, b) => a - b), [0, 0, 0, 20]);
    const tags = await db.petTag.findMany({ where: { batchId: A.petBatchId } });
    assert.deepEqual(tags.map(x => x.publicCode).sort(), codesBefore, "las identidades públicas se conservan");
    assert.ok(tags.every(x => x.status === "RETIRED" && x.activationCodeHash === null), "códigos privados anulados y no regenerados");
    assert.deepEqual(await db.productUnit.findMany({ where: { batchId: A.batchId }, orderBy: { serial: "asc" } }), unitsBefore, "unidades, números y SKU intactos");
    const logs = await db.adminAuditLog.findMany({ where: { action: "PRODUCTION_BATCH_RETIRE", entityId: A.batchId } });
    assert.equal(logs.length, 1); const m = JSON.parse(logs[0].metadata!);
    assert.deepEqual([m.ref, m.retired, m.cause, m.searched, m.noneDelivered], [A.ref, 20, "PRIVATE_FILE_LOST", true, null]);
    assert.equal(await db.adminAuditLog.count({ where: { action: "PET_BATCH_RETIRE", entityId: A.petBatchId } }), 1);
    assert.equal(await db.adminAuditLog.count({ where: { action: "PET_BATCH_RETIRE_TAG", entityId: { in: tags.map(x => x.id) } } }), 20);
    const p = await rt.previewCoreBatchRetirement(A.batchId, db); assert.equal(p.alreadyRetired, true); assert.deepEqual(p.blockers, []);
    assert.ok(await state.isBatchRetired(A.batchId, db)); assert.deepEqual([...await state.retiredBatchIds([A.batchId, WITNESS.batchId], db)], [A.batchId]);
  });

  await t.test("después del retiro nada lo usa: activación, orden, recepción, estación, tarjetas; no vuelve a la vida", async () => {
    await fails(claim(A, 0), /Código de chapita inválido/);
    assert.equal(await repo.checkClaimableCodes({ publicCode: A.units[1].code, activationCode: A.units[1].secret }, db), false);
    await fails(issue(A), /no puede emitirse|elegible|retirada/i);
    await fails(st.recordReception({ batchId: A.batchId, receivedQuantity: 20, notes: null, actorUserId }, db), /retirado definitivamente/);
    await fails(cards(A), /retirado definitivamente/);
    await assert.rejects(db.petTag.update({ where: { id: A.units[0].tagId }, data: { status: "UNASSIGNED" } }));
    assert.equal(await db.productActivationCard.count({ where: { unit: { batchId: A.batchId } } }), 0);
  });

  await t.test("pérdida y exposición se distinguen: la duda obliga a declarar exposición, que anula los códigos", async () => {
    const l = await lot(3); as(SA);
    const r = await act.retireCoreBatchAction({ ...input(l), notExposed: undefined } as never); assert.equal(r.ok, false); assert.match(JSON.stringify(r), /archivo expuesto/);
    assert.deepEqual(await statuses(l), { UNASSIGNED: 3 });
    assert.equal((await retire(l, { cause: "PRIVATE_FILE_EXPOSED", searched: false, notExposed: false })).retired, 3);
    const a = await db.adminAuditLog.findFirstOrThrow({ where: { action: "PRODUCTION_BATCH_RETIRE", entityId: l.batchId } }); const m = JSON.parse(a.metadata!);
    assert.deepEqual([m.cause, m.notExposed, m.searched], ["PRIVATE_FILE_EXPOSED", null, false]);
    for (const i of [0, 1, 2]) await fails(claim(l, i), /Código de chapita inválido/);
    assert.equal(await db.petTag.count({ where: { id: { in: l.units.map(u => u.tagId) }, activationCodeHash: { not: null } } }), 0);
  });

  await t.test("chapitas en uso o registros de clientes en curso: no se retira ninguna", async () => {
    const l = await lot(5); await claim(l, 2);
    await unchanged(l, () => retire(l), /ya fueron activadas/);
    assert.deepEqual(await statuses(l), { UNASSIGNED: 4, ACTIVE: 1 });
  });

  await t.test("orden vigente: primero se cancela; entregada y cancelada: exige declarar las piezas y conserva la retención", async () => {
    const l = await lot(6); const o = await issue(l, [1, 2, 3, 4]);
    await unchanged(l, () => retire(l), new RegExp(`${o.orderRef} está vigente`));
    await ord.registerHandoff({ id: o.id, actorUserId }, db);
    await unchanged(l, () => retire(l, { pieces: "Cuatro piezas destruidas" }), /avisa al proveedor/);
    await ord.cancelOrder({ id: o.id, confirmRef: o.orderRef, reason: "Se perdió el archivo privado", confirmed: true, handedOff: true, actorUserId }, db);
    await unchanged(l, () => retire(l), /indica qué se hizo con ellas/);
    assert.equal((await retire(l, { pieces: "El taller destruyó 4 piezas" })).retired, 6);
    assert.equal(await db.productionOrderUnit.count({ where: { orderId: o.id, committedUnitId: { not: null } } }), 4, "la orden y sus retenciones quedan como historia");
  });

  await t.test("piezas ya recibidas: la orden no puede cancelarse, el lote sí se retira y no salen más archivos", async () => {
    const l = await lot(3); const o = await issue(l); await ord.registerHandoff({ id: o.id, actorUserId }, db);
    await st.recordReception({ batchId: l.batchId, receivedQuantity: 3, notes: null, actorUserId }, db);
    await fails(ord.cancelOrder({ id: o.id, confirmRef: o.orderRef, reason: "Se perdió el archivo privado", confirmed: true, handedOff: true, actorUserId }, db), /ya no puede cancelarse/);
    const p = await rt.previewCoreBatchRetirement(l.batchId, db);
    assert.deepEqual(p.blockers, []); assert.match(p.warnings.join(" "), /queda en el historial/); assert.equal(p.physical.receivedPieces, 3);
    const sid = await openS(l); // sesión abierta antes del retiro
    assert.equal((await retire(l, { pieces: "Tres chapitas contadas y destruidas" })).retired, 3);
    await fails(ord.releaseOrderPackage({ id: o.id, actorUserId }, db), /retirado definitivamente/);
    await fails(ord.registerHandoff({ id: o.id, actorUserId }, db), /retirado definitivamente/);
    assert.ok(await ord.getOrder(o.id, db), "la orden se sigue consultando");
    const x = await st.scanQr({ sessionId: sid, qrText: qrOf(l, 0), requestId: randomUUID(), actorUserId }, db);
    assert.deepEqual([x.result, x.reasons], ["BLOCKED_PRE_WRITE", ["SOURCE_NOT_ELIGIBLE"]]);
    await fails(openS(l), /retirado definitivamente/);
  });

  await t.test("unidad en proceso en la estación: bloquea; al cerrar la sesión se puede", async () => {
    const l = await lot(2); await issue(l); await st.recordReception({ batchId: l.batchId, receivedQuantity: 2, notes: null, actorUserId }, db);
    const sid = await openS(l); await st.scanQr({ sessionId: sid, qrText: qrOf(l, 0), requestId: randomUUID(), actorUserId }, db);
    await unchanged(l, () => retire(l, { pieces: "Dos piezas destruidas" }), /en proceso en la estación/);
    await st.closeSession(sid, actorUserId, db);
    assert.equal((await retire(l, { pieces: "Dos piezas destruidas" })).retired, 2);
  });

  await t.test("conciliadas: exige confirmar que ninguna se entregó; una chapita retirada sola no se concilia ni a mitad del proceso", async () => {
    const l = await lot(4); await issue(l); await st.recordReception({ batchId: l.batchId, receivedQuantity: 4, notes: null, actorUserId }, db);
    const qc = await openS(l); for (const n of [0, 1, 2, 3]) await approve(l, qc, n); await st.closeSession(qc, actorUserId, db);
    await cards(l);
    const sid = await openS(l);
    assert.equal((await reconcile(l, sid, 0)).result, "RECONCILED");
    await inv.retireUnassignedTag(l.units[1].tagId, actorUserId, "pieza defectuosa ficticia", db);
    const b = await recScan(sid, l, 1); assert.deepEqual([b.result, b.reasons], ["BLOCKED", ["SOURCE_NOT_ELIGIBLE"]]); assert.match(b.messages[0], /no se concilia ni se embala/);
    let x = await recScan(sid, l, 2); x = await rc.reconcileReadNfc({ ...ctx(sid, x), reading: reading(l.units[2].uid, nfc(l, 2)) }, db); assert.equal(x.result, null);
    await unchanged(l, () => retire(l, { pieces: "Cuatro piezas destruidas", noneDelivered: true, confirmPartial: true }), /en proceso en la estación/);
    await inv.retireUnassignedTag(l.units[2].tagId, actorUserId, "pieza defectuosa ficticia", db);
    x = await rc.reconcileScanCard({ ...ctx(sid, x), cardText: ac.cardQrText(cardCode(l, 2)) }, db);
    assert.deepEqual([x.result, x.reasons], ["BLOCKED", ["SOURCE_NOT_ELIGIBLE"]]);
    assert.equal((await db.productUnit.findUniqueOrThrow({ where: { id: l.units[2].id } })).productionStatus, "QC_APPROVED");
    await st.closeSession(sid, actorUserId, db);
    const p = await rt.previewCoreBatchRetirement(l.batchId, db); assert.match(p.warnings.join(" "), /NO hace falta retirar/); assert.match(p.warnings.join(" "), /NO son seguras/); assert.match(p.warnings.join(" "), /pudieron venderse/);
    await unchanged(l, () => retire(l, { pieces: "Cuatro piezas destruidas", confirmPartial: true }), /ninguna se vendió/);
    await unchanged(l, () => retire(l, { pieces: "Cuatro piezas destruidas", noneDelivered: true }), /ya tiene 2 unidad/);
    assert.equal((await retire(l, { pieces: "Cuatro piezas y tarjetas destruidas", noneDelivered: true, confirmPartial: true })).retired, 2);
    assert.equal(await db.productActivationCard.count({ where: { unit: { batchId: l.batchId }, status: "ACTIVE" } }), 4, "las tarjetas quedan como historia");
    await fails(claim(l, 0), /Código de chapita inválido/);
  });

  await t.test("un fallo a mitad del retiro no deja nada", async () => {
    const l = await lot(4); const before = await snap(l);
    await db.$executeRawUnsafe(`CREATE FUNCTION e19_fail() RETURNS trigger AS $$ BEGIN IF NEW."action" = 'PRODUCTION_BATCH_RETIRE' THEN RAISE EXCEPTION 'fallo simulado'; END IF; RETURN NEW; END; $$ LANGUAGE plpgsql`);
    await db.$executeRawUnsafe(`CREATE TRIGGER e19_fail BEFORE INSERT ON "AdminAuditLog" FOR EACH ROW EXECUTE FUNCTION e19_fail()`);
    try { as(SA); const r = await act.retireCoreBatchAction(input(l)); assert.equal(r.ok, false); assert.doesNotMatch(JSON.stringify(r), /fallo simulado/); }
    finally { await db.$executeRawUnsafe(`DROP TRIGGER e19_fail ON "AdminAuditLog"`); await db.$executeRawUnsafe(`DROP FUNCTION e19_fail()`); }
    assert.equal(await snap(l), before); assert.equal((await retire(l)).retired, 4);
  });

  await t.test("carreras con activaciones, emisión, recepción y escaneo: un solo resultado coherente, sin interbloqueos", async () => {
    const dl = async () => Number((await db.$queryRaw<{ n: bigint }[]>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`)[0].n);
    const start = await dl(); let won = 0;
    for (let i = 0; i < 8; i++) {
      const l = await lot(6); const settle = (p: Promise<unknown>) => p.then(() => true, (e: Error) => { assert.ok(/^(ProductionError|PetError)$/.test(e.constructor.name) || /ProductionError|PetError/.test(e.name), `${e.constructor.name}: ${e.message}`); return false; });
      const [r, c, o] = await Promise.all([settle(retire(l, { pieces: "Piezas contadas y destruidas" })), settle(claim(l, i % 6)), settle(issue(l)),
        settle(st.recordReception({ batchId: l.batchId, receivedQuantity: 6, notes: null, actorUserId }, db))]);
      const s: Record<string, number> = await statuses(l);
      if (c) assert.equal(s.ACTIVE, 1);
      if (r) { won++; assert.deepEqual(s, { RETIRED: 6 }); assert.equal(c, false); } else assert.equal(s.RETIRED ?? 0, 0, "todo o nada");
      if (r && o) assert.fail("no puede quedar retirado con una orden recién emitida y cancelable");
    }
    t.diagnostic(`el retiro ganó ${won} de 8 carreras`);
    await new Promise(r => setTimeout(r, 1500)); assert.equal(await dl(), start);
  });

  await t.test("1.000 unidades", async () => {
    const l = await lot(1000, false); const t0 = Date.now(); assert.equal((await retire(l)).retired, 1000); t.diagnostic(`1.000 unidades en ${Date.now() - t0} ms`);
  });

  await t.test("el lote ajeno quedó idéntico y ningún código privado llegó a la auditoría", async () => {
    assert.equal(await snap(WITNESS), witness0);
    const logs = (await db.adminAuditLog.findMany({ where: { actorUserId }, select: { metadata: true } })).map(x => x.metadata ?? "").join("\n");
    for (const s of secrets) assert.ok(!logs.includes(s));
  });
  await db.$disconnect();
});
