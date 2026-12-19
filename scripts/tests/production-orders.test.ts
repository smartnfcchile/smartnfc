import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomInt, randomUUID } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { decodeQr, pageText, readPdf, rebuild } from "./helpers/pdf-qr";

// SmartNFC Core · E1.7 — órdenes de fabricación persistentes: permisos, bloqueos comerciales, emisión transaccional e
// idempotente, carreras, interrupciones, historial inmutable, cancelación auditada, separación de códigos privados y ausencia
// de interbloqueos con activaciones, cambios de SKU y recepciones simultáneas.
// Datos 100 % ficticios. Solo PostgreSQL desechable en loopback cuyo nombre incluya "disposable".
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;

test("E1.7 · reglas puras: códigos privados en campos libres", () => {
  const { mentionsPrivateCode } = require("../../lib/production/order-rules") as typeof import("../../lib/production/order-rules");
  for (const t of ["ABCD-EFGH-2345-WXYZ", "usar abcd efgh 2345 wxyz para probar", "ABCDEFGH2345WXYZ", "código: ABCD EFGH 2345 WXYZ.", "con ABCD EFGH 2345 WXYZ", "ABCDEFGHJKMNPQRS", "ABCD-EFGH-JKMN-PQRS"]) assert.equal(mentionsPrivateCode(t), true, t);
  for (const t of ["Taller Ejemplo SpA", "OF-PET-20261218-ABC234-20261218T120000Z-R1", "Entregar 400 unidades antes del 2026-12-30", "a".repeat(64), "Contacto +56 9 1234 5678", "Todo como esta para este lote", "Reemplaza 2345 2345 2345 2345"]) assert.equal(mentionsPrivateCode(t), false, t);
});

test("E1.7: órdenes de fabricación persistentes", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  process.env.VERCEL_ENV = "production"; // reglas reales de producción sobre la base desechable
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => { throw new Error("caché no disponible"); } };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const station = require("../../lib/production/station") as typeof import("../../lib/production/station");
  const catalog = require("../../lib/production/catalog") as typeof import("../../lib/production/catalog");
  const nb = require("../../lib/production/new-batch") as typeof import("../../lib/production/new-batch");
  const mo = require("../../lib/production/manufacturing-order") as typeof import("../../lib/production/manufacturing-order");
  const rules = require("../../lib/production/order-rules") as typeof import("../../lib/production/order-rules");
  const ord = require("../../lib/production/orders") as typeof import("../../lib/production/orders");
  const { renderOrderPdf } = require("../../lib/production/order-pdf") as typeof import("../../lib/production/order-pdf");
  const act = require("../../app/superadmin/produccion/order-actions") as typeof import("../../app/superadmin/produccion/order-actions");
  type IssueInput = import("../../lib/production/orders").IssueOrderInput;

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER", accountKind: "PERSONAL" | "ORGANIZATION" | null) => {
    const c = await db.company.create({ data: { name: `Órdenes ${name} ${sfx}`, accountKind } });
    const u = await db.user.create({ data: { companyId: c.id, email: `ordenes-${name}-${sfx}@example.test`, role } });
    return { userId: u.id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN", null), OWNER = await mk("owner", "COMPANY_OWNER", "ORGANIZATION"), TUTOR = await mk("tutor", "COMPANY_OWNER", "PERSONAL");
  const as = (u: typeof SA | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  // SKU ficticios: los ocho comerciales no se tocan.
  const commercialBefore = await db.productSku.findMany({ where: { id: { startsWith: "sku_pet_" } }, orderBy: { sku: "asc" } });
  const sku = (code: string, o: Partial<{ specStatus: "CONFIRMED" | "REFERENCE"; chipModel: string | null; mm: number }> = {}) => db.productSku.create({ data: {
    sku: `${code}-${sfx}`.toUpperCase(), name: `Modelo ficticio ${code}`, line: "PET", widthMm: o.mm ?? 30, heightMm: o.mm ?? 30, material: "Material ficticio",
    chipModel: o.chipModel === undefined ? "Chip ficticio" : o.chipModel, specStatus: o.specStatus ?? "CONFIRMED", attributes: {} } });
  const A = await sku("FICTA"), B = await sku("FICTB", { mm: 27 }), NOCHIP = await sku("FICTN", { chipModel: null });

  type Lot = { batchId: string; ref: string; codes: { publicCode: string; activationCode: string }[]; csv: string };
  const lot = async (lines: { skuId: string; quantity: number }[], confirm = true): Promise<Lot> => {
    const r = await nb.createCommercialBatch({ line: "PET", label: `Lote ficticio ${sfx} ${randomUUID().slice(0, 4)}`, lines, requestKey: randomUUID(), actorUserId: SA.userId }, db);
    assert.ok(r.status === "created");
    if (confirm) await nb.confirmPrivateFile({ batchId: r.batchId, fileSha256: r.privateFile.sha256, actorUserId: SA.userId }, db);
    const codes = r.privateFile.csv.split(/\r?\n/).filter(l => l.startsWith(r.ref)).map(l => l.split(",")).map(c => ({ publicCode: c[2], activationCode: c[3] }));
    assert.equal(codes.length, r.unitCount);
    return { batchId: r.batchId, ref: r.ref, codes, csv: r.privateFile.csv };
  };
  const QR = { [A.sku]: 14, [B.sku]: 12, [NOCHIP.sku]: 12 };
  /** Solicitud como la arma la pantalla: lee el estado, calcula la revisión del operador y genera una clave. */
  const req = async (batchId: string, serials: number[] | null, o: Partial<IssueInput> = {}): Promise<IssueInput> => {
    const snap = (await core.getOrderSnapshot(batchId, db))!;
    const selection = o.selection ?? { selection: serials ? { scope: "serials" as const, serials } : { scope: "all" as const } };
    const qr = o.qrMmBySku ?? QR;
    return { batchId, requestKey: randomUUID(), selection, print: mo.DEFAULT_PRINT, qrMmBySku: qr, supplier: "Taller ficticio", notes: null,
      reviewed: await rules.reviewToken(snap, mo.evaluateSelection(snap, selection), qr), actorUserId: SA.userId, ...o };
  };
  const issue = async (batchId: string, serials: number[] | null, o: Partial<IssueInput> = {}) => ord.issueOrder(await req(batchId, serials, o), db);
  const fails = async (p: Promise<unknown>, re: RegExp) => {
    const e = await p.then(() => null, x => x as Error & { issues?: { message: string }[] });
    assert.ok(e, "debía rechazarse"); assert.match(`${e.message} ${(e.issues ?? []).map(i => i.message).join(" ")}`, re);
  };
  const totals = async (batchId: string) => ({ orders: await db.productionOrder.count({ where: { productionBatchId: batchId } }), units: await db.productionOrderUnit.count({ where: { order: { productionBatchId: batchId } } }),
    audits: await db.adminAuditLog.count({ where: { entityType: "ProductionOrder", metadata: { contains: batchId } } }) });
  const cancel = (id: string, orderRef: string, o: Partial<Parameters<typeof ord.cancelOrder>[0]> = {}, hooks = {}) =>
    ord.cancelOrder({ id, confirmRef: orderRef, reason: "Cambio de proveedor ficticio", confirmed: true, handedOff: false, actorUserId: SA.userId, ...o }, db, hooks);
  const verify = (id: string, orderRef: string, serials: number[], o: Partial<Parameters<typeof ord.verifyPhysicalAbsence>[0]> = {}, hooks = {}) =>
    ord.verifyPhysicalAbsence({ id, confirmRef: orderRef, serials, detail: "Conteo ficticio en el taller: no se fabricaron", confirmed: true, actorUserId: SA.userId, ...o }, db, hooks);
  const handoff = (id: string) => ord.registerHandoff({ id, actorUserId: SA.userId }, db);
  const deadlocks = async () => Number((await db.$queryRaw<{ n: bigint }[]>`SELECT deadlocks AS n FROM pg_stat_database WHERE datname = current_database()`)[0].n);
  const deadlocksAtStart = await deadlocks();
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  await t.test("permisos: emitir, buscar, entregar, cancelar y verificar exige SUPERADMIN", async () => {
    const L = await lot([{ skuId: A.id, quantity: 2 }]); const input = await req(L.batchId, null);
    for (const who of [null, OWNER]) {
      as(who);
      for (const r of [await act.issueOrderAction(input), await act.findOrderAction(input.requestKey), await act.cancelOrderAction({ id: "x", confirmRef: "x", reason: "x", confirmed: true, handedOff: false }),
        await act.handoffOrderAction("x"), await act.verifyPhysicalAction({ id: "x", confirmRef: "x", serials: [1], detail: "x", confirmed: true })])
        assert.deepEqual(r, { ok: false, error: "Permisos insuficientes." });
    }
    assert.deepEqual(await totals(L.batchId), { orders: 0, units: 0, audits: 0 });
    as(SA);
    const r = await act.issueOrderAction(input); // la caché falla después del commit: no es un error de la orden
    assert.ok(r.ok); assert.equal(r.result.status, "issued");
    const found = await act.findOrderAction(input.requestKey); assert.ok(found.ok); assert.equal(found.found?.id, r.result.id);
  });

  await t.test("bloqueos comerciales: no se emite ni se guarda nada", async () => {
    const pending = await lot([{ skuId: A.id, quantity: 3 }], false);
    await fails(issue(pending.batchId, null), /archivo privado del lote todavía no se verifica/);
    const L = await lot([{ skuId: A.id, quantity: 6 }, { skuId: B.id, quantity: 2 }]);
    await fails(issue(L.batchId, null, { qrMmBySku: { ...QR, [B.sku]: 20 } }), /no cabe en la pieza/);
    await fails(issue(L.batchId, null, { qrMmBySku: {} }), /no cabe en la pieza/); // el tamaño por defecto tampoco se cuela
    await db.productSku.update({ where: { id: B.id }, data: { specStatus: "REFERENCE" } });
    await fails(issue(L.batchId, null), /no está confirmada/);
    await db.productSku.update({ where: { id: B.id }, data: { specStatus: "CONFIRMED" } });
    const N = await lot([{ skuId: NOCHIP.id, quantity: 2 }]);
    await fails(issue(N.batchId, null), /incompleta/);
    await fails(issue(L.batchId, null, { supplier: "  " }), /proveedor/);
    await fails(issue(L.batchId, null, { requestKey: "x" }), /clave de la solicitud/);
    await fails(issue(L.batchId, [99]), /no existen en el lote/);
    await fails(issue(L.batchId, null, { selection: { selection: { scope: "all" }, skus: ["NO-EXISTE"] } }), /desconocidos/);
    await fails(issue(L.batchId, null, { reviewed: "0".repeat(64) }), /cambió desde que revisaste/);
    for (const [pid] of [[pending.batchId], [L.batchId], [N.batchId]]) assert.deepEqual(await totals(pid), { orders: 0, units: 0, audits: 0 });
    // Lote importado: no hay huella de su archivo privado.
    const imported = await repo.createTagBatchWithId({ label: `Importado ${sfx}`, quantity: 2, kind: "COMMERCIAL", createdByUserId: SA.userId }, db);
    const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory"), pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
    const csv = pm.parsePetPublicCsv((await inv.exportBatchPublic(imported.batchId, db)).csv); assert.ok(csv.ok);
    const m = await pm.createManifest(csv.value);
    const r = await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    await db.productUnit.updateMany({ where: { batchId: r.batchId }, data: { skuId: A.id } });
    await fails(issue(r.batchId, null), /se importó/);
  });

  const M = await lot([{ skuId: A.id, quantity: 12 }, { skuId: B.id, quantity: 8 }]);
  let first: Awaited<ReturnType<typeof issue>>;

  await t.test("emisión: subconjunto, instantánea, unidades comprometidas y auditoría; luego el resto del lote", async () => {
    first = await issue(M.batchId, [1, 2, 3, 4, 13, 14], { notes: "Entrega ficticia" });
    const d = (await ord.getOrder(first.id, db))!;
    assert.equal(d.status, "ISSUED"); assert.equal(d.supplier, "Taller ficticio"); assert.equal(d.batchRef, M.ref);
    assert.deepEqual(d.order!.skus.map(s => [s.sku, s.quantity, s.qrMm, s.serials, s.material, s.chipModel, s.widthMm]), [[A.sku, 4, 14, "1-4", "Material ficticio", "Chip ficticio", 30], [B.sku, 2, 12, "13-14", "Material ficticio", "Chip ficticio", 27]]);
    assert.equal(d.order!.revision, 1); assert.deepEqual(d.order!.print, mo.DEFAULT_PRINT); assert.equal(d.order!.demo, false); assert.equal(d.order!.notes, "Entrega ficticia");
    assert.deepEqual(d.history.map(h => h.action), ["PRODUCTION_ORDER_ISSUE"]); assert.deepEqual(d.changes, []);
    await fails(issue(M.batchId, null), new RegExp(`comprometidas en la orden vigente ${first.orderRef}: 1-4, 13-14`));
    await fails(issue(M.batchId, [4, 5]), /comprometidas/);
    const rest = await issue(M.batchId, [...range(5, 12), ...range(15, 20)]);
    assert.notEqual(rest.orderRef, first.orderRef); assert.equal(rest.totalUnits, 14);
    const l = await ord.listOrders({ batchId: M.batchId }, db);
    assert.deepEqual([l.total, l.orders[0].id, l.orders[1].skus], [2, rest.id, [{ sku: A.sku, quantity: 4 }, { sku: B.sku, quantity: 2 }]]);
    const whole = await lot([{ skuId: A.id, quantity: 5 }]); assert.equal((await issue(whole.batchId, null)).totalUnits, 5);
  });

  await t.test("idempotencia: reintentos y 8 envíos simultáneos de la misma solicitud → una sola orden", async () => {
    const L = await lot([{ skuId: A.id, quantity: 10 }]); const input = await req(L.batchId, range(1, 5));
    const rs = await Promise.all(range(1, 8).map(() => ord.issueOrder(input, db)));
    assert.equal(new Set(rs.map(r => r.id)).size, 1); assert.equal(rs.filter(r => r.status === "issued").length, 1);
    assert.equal((await ord.issueOrder({ ...input, selection: { selection: { scope: "serials", serials: [5, 4, 3, 2, 1, 1] } } }, db)).status, "already_issued"); // mismo contenido
    await fails(ord.issueOrder({ ...input, supplier: "Otro taller" }, db), /datos distintos/);
    await fails(ord.issueOrder({ ...input, selection: { selection: { scope: "serials", serials: range(6, 10) } } }, db), /datos distintos/);
    assert.deepEqual(await totals(L.batchId), { orders: 1, units: 5, audits: 1 });
    // Repetir una solicitud ya cancelada no la revive ni emite otra.
    await cancel(rs[0].id, rs[0].orderRef);
    const again = await ord.issueOrder(input, db); assert.deepEqual([again.status, again.cancelled, again.id], ["already_issued", true, rs[0].id]);
  });

  await t.test("carreras: solicitudes distintas sobre las mismas unidades → solo una gana; unidades distintas → todas", async () => {
    const L = await lot([{ skuId: A.id, quantity: 30 }]);
    const over = await Promise.all(range(1, 6).map(i => req(L.batchId, range(i, i + 9)))); // todas comparten la unidad 6-10
    const r = await Promise.allSettled(over.map(i => ord.issueOrder(i, db)));
    assert.equal(r.filter(x => x.status === "fulfilled").length, 1);
    for (const x of r) if (x.status === "rejected") assert.match(JSON.stringify(x.reason.issues), /comprometidas/);
    assert.deepEqual(await totals(L.batchId), { orders: 1, units: 10, audits: 1 });
    const D = await lot([{ skuId: A.id, quantity: 12 }]);
    const inputs = await Promise.all([range(1, 4), range(5, 8), range(9, 12)].map(s => req(D.batchId, s)));
    const ok = await Promise.all(inputs.map(i => ord.issueOrder(i, db)));
    assert.equal(new Set(ok.map(o => o.orderRef)).size, 3); assert.equal((await totals(D.batchId)).units, 12);
  });

  await t.test("interrupciones: un fallo o la pérdida de la conexión a mitad de la emisión no deja nada", async () => {
    const L = await lot([{ skuId: A.id, quantity: 6 }]); const input = await req(L.batchId, null);
    const boom = async () => { throw new Error("corte simulado"); };
    await assert.rejects(ord.issueOrder(input, db, { afterOrder: boom }), /corte simulado/);
    await assert.rejects(ord.issueOrder(input, db, { beforeCommit: boom }), /corte simulado/);
    await assert.rejects(ord.issueOrder(input, db, { beforeCommit: async tx => {
      const [{ pid }] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      await db.$queryRaw`SELECT pg_terminate_backend(${pid}::int)`;
    } }));
    assert.deepEqual(await totals(L.batchId), { orders: 0, units: 0, audits: 0 });
    const done = await ord.issueOrder(input, db); assert.equal(done.status, "issued"); // misma clave, tras el corte
    assert.equal((await ord.findOrderByRequestKey(input.requestKey, db))?.id, done.id);
    await assert.rejects(cancel(done.id, done.orderRef, {}, { beforeCommit: boom }), /corte simulado/);
    assert.equal((await ord.getOrder(done.id, db))!.status, "ISSUED"); assert.equal(await db.productionOrderUnit.count({ where: { orderId: done.id, committedUnitId: null } }), 0);
  });

  await t.test("historial inmutable: cambiar el catálogo no altera la orden ni sus archivos", async () => {
    const files = async () => { const d = (await ord.getOrder(first.id, db))!; const f = rules.orderPublicFiles(d.order!, false); return { d, json: f.json.text, csv: f.csv!.text, pdf: Buffer.from((await renderOrderPdf(d.order!)).bytes).toString("base64") }; };
    const before = await files();
    await catalog.updateSku(A.id, { sku: A.sku, name: "Nombre nuevo", line: "PET", widthMm: 25, heightMm: 25, material: "Otro material", chipModel: "Otro chip", specStatus: "CONFIRMED" } as never, SA.userId, db);
    const after = await files();
    assert.equal(after.json, before.json); assert.equal(after.csv, before.csv); assert.equal(after.pdf, before.pdf);
    assert.match(after.d.changes.join(" "), /cambio FÍSICO/);
    await db.productSku.update({ where: { id: A.id }, data: { name: A.name, widthMm: 30, heightMm: 30, material: A.material, chipModel: A.chipModel } });
    // La base rechaza cualquier alteración, aunque no pase por la aplicación.
    const no = (p: Promise<unknown>, re: RegExp) => assert.rejects(p, re);
    await no(db.$executeRaw`UPDATE "ProductionOrder" SET "orderText" = replace("orderText", 'ficticio', 'falso') WHERE id = ${first.id}`, /inmutable/);
    await no(db.$executeRaw`UPDATE "ProductionOrder" SET supplier = 'Otro' WHERE id = ${first.id}`, /inmutable/);
    await no(db.$executeRaw`DELETE FROM "ProductionOrderUnit" WHERE "orderId" = ${first.id}`, /no se eliminan/);
    await no(db.$executeRaw`DELETE FROM "ProductionOrder" WHERE id = ${first.id}`, /no se eliminan/);
    await no(db.$executeRaw`UPDATE "ProductionOrderUnit" SET "committedUnitId" = NULL WHERE "orderId" = ${first.id}`, /solo se liberan al cancelarla/);
    // Cancelar sin liberar las unidades (o dejar una orden a medias) no puede confirmarse.
    await no(db.$executeRaw`UPDATE "ProductionOrder" SET status = 'CANCELLED', "cancelledAt" = now(), "cancelledByUserId" = 'x', "cancelReason" = 'motivo ficticio' WHERE id = ${first.id}`, /incompleta/);
    assert.equal((await ord.getOrder(first.id, db))!.status, "ISSUED");
  });

  await t.test("la base impide por sí sola la doble asignación y agregar unidades a una orden emitida", async () => {
    const L = await lot([{ skuId: A.id, quantity: 4 }]); const o = await issue(L.batchId, [1, 2]);
    const units = await db.productUnit.findMany({ where: { batchId: L.batchId }, orderBy: { serial: "asc" } });
    const row = await db.productionOrder.findUniqueOrThrow({ where: { id: o.id } });
    const { id: _id, ...copy } = row; void _id;
    await assert.rejects(db.$transaction(async tx => {
      const n = await tx.productionOrder.create({ data: { ...copy, requestKey: randomUUID(), orderRef: `${row.orderRef}-X`, sha256: "a".repeat(64), totalUnits: 1 } });
      await tx.productionOrderUnit.create({ data: { orderId: n.id, unitId: units[0].id, serial: 1, skuId: A.id, committedUnitId: units[0].id } });
    }), /Unique constraint/);
    await assert.rejects(db.productionOrderUnit.create({ data: { orderId: o.id, unitId: units[2].id, serial: 3, skuId: A.id, committedUnitId: units[2].id } }), /no admite más unidades/);
    await assert.rejects(db.productionOrder.create({ data: { ...copy, requestKey: randomUUID(), orderRef: `${row.orderRef}-Y`, sha256: "b".repeat(64) } }), /incompleta/);
  });

  await t.test("el SKU de una unidad comprometida no cambia hasta cancelar la orden", async () => {
    const L = await lot([{ skuId: A.id, quantity: 4 }]); const o = await issue(L.batchId, [1, 2]);
    await fails(core.previewSkuAssignment(L.batchId, { mode: "serials", serials: [2, 3] }, B.id, db), new RegExp(`unidades 2 comprometidas en ${o.orderRef}`));
    await assert.rejects(db.$executeRaw`UPDATE "ProductUnit" SET "skuId" = ${B.id} WHERE "batchId" = ${L.batchId} AND serial = 1`, /comprometida/);
    await cancel(o.id, o.orderRef);
    const p = await core.previewSkuAssignment(L.batchId, { mode: "serials", serials: [2] }, B.id, db);
    assert.equal((await core.applySkuAssignment({ batchId: L.batchId, selection: { mode: "serials", serials: [2] }, targetSkuId: B.id, token: p.token, actorUserId: SA.userId }, db)).applied, 1);
  });

  await t.test("cancelación: reglas, auditoría única, archivos marcados y reemplazo con la revisión siguiente", async () => {
    const L = await lot([{ skuId: A.id, quantity: 5 }]); const o = await issue(L.batchId, null);
    await fails(cancel(o.id, o.orderRef, { reason: "corto" }), /motivo/);
    await fails(cancel(o.id, "OF-OTRA"), /no coincide/);
    await fails(cancel(o.id, o.orderRef, { confirmed: false }), /no se envió a ningún proveedor/);
    await fails(cancel(o.id, o.orderRef, { reason: "El código es ABCD-EFGH-2345-WXYZ" }), /código privado/);
    await fails(issue(L.batchId, null, { replacesOrderId: o.id }), /sigue vigente/);
    const rs = await Promise.all(range(1, 5).map(() => cancel(o.id, o.orderRef)));
    assert.equal(rs.filter(r => !r.alreadyCancelled).length, 1); assert.equal(rs.reduce((n, r) => n + r.released, 0), 5);
    const d = (await ord.getOrder(o.id, db))!;
    assert.deepEqual(d.history.map(h => h.action), ["PRODUCTION_ORDER_ISSUE", "PRODUCTION_ORDER_CANCEL"]); assert.equal(d.cancelReason, "Cambio de proveedor ficticio");
    const f = rules.orderPublicFiles(d.order!, true), pdf = await renderOrderPdf(d.order!, { cancelled: true });
    assert.match(f.json.name, /^CANCELADA-/); assert.equal(f.csv, null); assert.match(pdf.filename, /^CANCELADA-/);
    assert.equal(f.json.text, (await db.productionOrder.findUniqueOrThrow({ where: { id: o.id } })).orderText);
    const pages = readPdf(pdf.bytes).pages; assert.equal(pages.length, pdf.pages);
    for (const p of pages) { assert.match(pageText(p), /ORDEN CANCELADA — NO FABRICAR/); assert.equal(p.groups.length, 0); } // sin ningún QR (E1.8)
    const r2 = await issue(L.batchId, null, { replacesOrderId: o.id });
    assert.match(r2.orderRef, /-R2$/); assert.equal((await ord.getOrder(r2.id, db))!.replaces?.id, o.id); assert.equal((await ord.getOrder(o.id, db))!.replacedBy[0].id, r2.id);
    const X = await lot([{ skuId: A.id, quantity: 3 }]);
    await fails(issue(X.batchId, null, { replacesOrderId: o.id }), /no es de este lote/);
    const x1 = await issue(X.batchId, [1]); await fails(issue(X.batchId, [2], { replacesOrderId: x1.id }), /sigue vigente/);
    await assert.rejects(db.$executeRaw`UPDATE "ProductionOrder" SET status = 'ISSUED', "cancelledAt" = NULL, "cancelledByUserId" = NULL, "cancelReason" = NULL WHERE id = ${o.id}`, /inmutable/);
  });

  await t.test("orden ya entregada: cancelarla retiene las unidades hasta verificar físicamente cada pieza", async () => {
    const L = await lot([{ skuId: A.id, quantity: 10 }]); const o = await issue(L.batchId, range(1, 6));
    assert.equal((await ord.getOrder(o.id, db))!.handedOffAt, null);
    await Promise.all(range(1, 4).map(() => handoff(o.id))); // varias descargas: una sola entrega registrada
    const at = (await ord.getOrder(o.id, db))!.handedOffAt; assert.ok(at);
    await fails(verify(o.id, o.orderRef, [1]), /no están retenidos/); // la orden sigue vigente
    await fails(cancel(o.id, o.orderRef), /se descargaron mientras la cancelabas/); // pantalla desactualizada
    await fails(cancel(o.id, o.orderRef, { handedOff: true, confirmed: false }), /avisado de detener/);
    const c = await cancel(o.id, o.orderRef, { handedOff: true }); assert.deepEqual([c.released, c.held], [0, 6]);
    let d = (await ord.getOrder(o.id, db))!; assert.equal(d.status, "CANCELLED"); assert.deepEqual(d.heldSerials, range(1, 6)); assert.equal(d.handedOffAt, at);
    assert.equal((await ord.listOrders({ batchId: L.batchId }, db)).orders[0].held, 6);
    // Retenidas: ni otra orden, ni un reemplazo, ni un cambio de SKU, ni la base directamente.
    const blocked = new RegExp(`retenidas por la orden cancelada ${o.orderRef} hasta verificar su situación física`);
    await fails(issue(L.batchId, [1, 2]), blocked); await fails(issue(L.batchId, range(1, 6), { replacesOrderId: o.id }), blocked);
    await fails(core.previewSkuAssignment(L.batchId, { mode: "serials", serials: [1] }, B.id, db), /retenidas/);
    await assert.rejects(db.$executeRaw`UPDATE "ProductionOrderUnit" SET "committedUnitId" = NULL WHERE "orderId" = ${o.id}`, /retenida hasta verificar/);
    // Verificación: todo o nada, con evidencia y solo sobre unidades retenidas.
    await fails(verify(o.id, o.orderRef, [1], { confirmed: false }), /no existen/); await fails(verify(o.id, "OF-OTRA", [1]), /no coincide/);
    await fails(verify(o.id, o.orderRef, [1], { detail: "corto" }), /cómo se verificó/); await fails(verify(o.id, o.orderRef, []), /números verificados/);
    await fails(verify(o.id, o.orderRef, [1, 7]), /no están retenidos por la orden: 7/);
    await repo.claimTag(TUTOR, { ...L.codes[5], newPet: { name: "Existe", species: "Perro" } }, db); // la pieza 6 existe: un cliente la activó
    await fails(verify(o.id, o.orderRef, range(1, 6)), /piezas existen.*: 6/);
    await assert.rejects(verify(o.id, o.orderRef, [1], {}, { beforeCommit: async () => { throw new Error("corte simulado"); } }), /corte simulado/);
    assert.equal(await db.productionOrderPhysicalCheck.count({ where: { orderId: o.id } }), 0);
    // Dos verificaciones simultáneas de las mismas piezas: solo una libera.
    const twice = await Promise.allSettled([verify(o.id, o.orderRef, [1, 2, 3]), verify(o.id, o.orderRef, [1, 2, 3])]);
    assert.equal(twice.filter(x => x.status === "fulfilled").length, 1);
    d = (await ord.getOrder(o.id, db))!; assert.deepEqual(d.heldSerials, [4, 5, 6]); assert.equal(d.physicalChecks[0].serials, "1-3"); assert.equal(d.order!.totalUnits, 6);
    assert.deepEqual(d.history.map(h => h.action), ["PRODUCTION_ORDER_ISSUE", "PRODUCTION_ORDER_HANDOFF", "PRODUCTION_ORDER_CANCEL", "PRODUCTION_ORDER_PHYSICAL_CHECK"]);
    const check = d.physicalChecks[0].id;
    await assert.rejects(db.$executeRaw`UPDATE "ProductionOrderPhysicalCheck" SET detail = 'otro detalle ficticio' WHERE id = ${check}`, /no se modifican/);
    await assert.rejects(db.$executeRaw`DELETE FROM "ProductionOrderPhysicalCheck" WHERE id = ${check}`, /no se modifican/);
    await fails(issue(L.batchId, [3, 4]), blocked);
    const r2 = await issue(L.batchId, [1, 2, 3], { replacesOrderId: o.id }); assert.match(r2.orderRef, /-R2$/);
    // La historia de la cancelada sigue íntegra aunque sus unidades ya estén en otra orden.
    const after = (await ord.getOrder(o.id, db))!; assert.deepEqual(after.order!.units.map(u => u.serial), range(1, 6)); assert.equal(after.cancelReason, "Cambio de proveedor ficticio");
    await assert.rejects(db.$executeRaw`UPDATE "ProductionOrder" SET "handedOffAt" = NULL, "handedOffByUserId" = NULL WHERE id = ${o.id}`, /inmutable/);
    // Descargar una copia ya cancelada no la convierte en entregada.
    const n = await issue(L.batchId, [8]); await cancel(n.id, n.orderRef); assert.deepEqual(await handoff(n.id), { cancelled: true }); assert.equal((await ord.getOrder(n.id, db))!.handedOffAt, null);
  });

  await t.test("descarga y cancelación simultáneas: nunca quedan libres las unidades de una orden entregada", async () => {
    const L = await lot([{ skuId: A.id, quantity: 8 }]);
    for (let i = 1; i <= 8; i++) {
      const o = await issue(L.batchId, [i]);
      const [, c] = await Promise.allSettled([handoff(o.id), cancel(o.id, o.orderRef)]);
      const d = (await ord.getOrder(o.id, db))!, taken = await db.productionOrderUnit.count({ where: { orderId: o.id, committedUnitId: { not: null } } });
      if (d.handedOffAt) { assert.equal(c.status, "rejected"); assert.equal(d.status, "ISSUED"); assert.equal(taken, 1); }
      else { assert.equal(c.status, "fulfilled"); assert.equal(d.status, "CANCELLED"); assert.equal(taken, 0); }
    }
  });

  await t.test("un código privado solo con letras se rechaza en todo campo que llega a órdenes, archivos o auditoría", async () => {
    const { hashActivationCode } = require("../../lib/pet/codes") as typeof import("../../lib/pet/codes");
    const LETTERS = Array.from({ length: 16 }, () => "ABCDEFGHJKMNPQRSTWXYZ"[randomInt(21)]).join(""), L = await lot([{ skuId: A.id, quantity: 4 }]);
    const tag = await db.petTag.findFirstOrThrow({ where: { publicCode: L.codes[0].publicCode } });
    await db.petTag.update({ where: { id: tag.id }, data: { activationCodeHash: hashActivationCode(LETTERS) } });
    const auditsBefore = await db.adminAuditLog.count();
    const cut = (sizes: number[], seps: string[]) => { let at = 0; return sizes.map((n, i) => LETTERS.slice(at, at += n) + (seps[i] ?? "")).join(""); };
    const odd = cut([3, 6, 3, 2, 2], ["-", "/", " ", "."]); assert.equal(rules.mentionsPrivateCode(odd), false); // agrupación irregular: solo la detecta la comparación exacta
    const o = await issue(L.batchId, [2]); const base = await db.adminAuditLog.count(); assert.equal(base, auditsBefore + 1);
    const spec = { sku: `X-${sfx}`.toUpperCase(), name: "Ficticio", line: "PET", attributes: {}, widthMm: "30", heightMm: "30", material: null, chipModel: null, specStatus: "REFERENCE" };
    for (const t of [LETTERS, LETTERS.toLowerCase(), cut([4, 4, 4, 4], ["-", "-", "-"]), odd, `Nota ${odd}.`, `x${LETTERS}9`]) {
      const re = /código privado/;
      await fails(issue(L.batchId, [1], { notes: t }), re); await fails(issue(L.batchId, [1], { supplier: t }), re); await fails(cancel(o.id, o.orderRef, { reason: t }), re);
      await fails(verify(o.id, o.orderRef, [2], { detail: t }), re);
      await fails(nb.createCommercialBatch({ line: "PET", label: t, lines: [{ skuId: A.id, quantity: 1 }], requestKey: randomUUID(), actorUserId: SA.userId }, db), re);
      await fails(repo.createTagBatchWithId({ label: t, quantity: 1, kind: "COMMERCIAL", createdByUserId: SA.userId }, db), re);
      for (const f of [{ name: t }, { material: t }, { chipModel: t }, { attributes: { color: t } }]) await fails(catalog.createSku({ ...spec, ...f }, SA.userId, db), re);
      await fails(catalog.updateSku(A.id, { ...spec, name: t }, SA.userId, db), re);
      await fails(station.recordReception({ batchId: L.batchId, receivedQuantity: 1, notes: t, actorUserId: SA.userId }, db), re);
      await fails(station.grantReprocess({ batchId: L.batchId, serial: 1, kind: "REPROCESS_VERIFY", reason: t, actorUserId: SA.userId }, db), re);
      const rec = require("../../lib/production/reconcile") as typeof import("../../lib/production/reconcile"), inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
      await fails(rec.reportLostCard({ batchId: L.batchId, serial: 1, reason: t, actorUserId: SA.userId }, db), re);
      await fails(rec.grantReconcileRetry({ batchId: L.batchId, serial: 1, reason: t, actorUserId: SA.userId }, db), re);
      await fails(inv.retireUnassignedTag(tag.id, SA.userId, t, db), re); await fails(inv.unlockTag(tag.id, SA.userId, t, db), re);
    }
    assert.equal(await db.adminAuditLog.count(), base); assert.deepEqual(await totals(L.batchId), { orders: 1, units: 1, audits: 1 });
    // Datos anteriores a esta regla (ficha y nombre del lote ya guardados): la emisión los detiene.
    await db.productSku.update({ where: { id: A.id }, data: { material: odd } });
    await fails(issue(L.batchId, [1]), /código privado/);
    await db.productSku.update({ where: { id: A.id }, data: { material: A.material } });
    assert.equal((await issue(L.batchId, [1], { notes: "Entregar según acuerdo con el taller, sin cambios" })).status, "issued"); // texto normal: sin falsos positivos
  });

  await t.test("no se cancela con evidencia de piezas existentes; un lote recibido completo no vuelve a ordenarse", async () => {
    const L = await lot([{ skuId: A.id, quantity: 4 }]); const o = await issue(L.batchId, [1, 2]);
    await station.recordReception({ batchId: L.batchId, receivedQuantity: 2, notes: null, actorUserId: SA.userId }, db);
    await fails(cancel(o.id, o.orderRef), /recepción de piezas/);
    await station.recordReception({ batchId: L.batchId, receivedQuantity: 4, notes: null, actorUserId: SA.userId }, db);
    await fails(issue(L.batchId, [3, 4]), /ya se recibió completo/);
    const P = await lot([{ skuId: A.id, quantity: 3 }]); const p = await issue(P.batchId, null);
    // Avance de la estación simulado directamente en la base desechable (sin pasar por un chip).
    await db.$transaction([db.$executeRaw`SET LOCAL session_replication_role = replica`, db.$executeRaw`UPDATE "ProductUnit" SET "productionStatus" = 'PROGRAMMING' WHERE "batchId" = ${P.batchId} AND serial = 2`]);
    await fails(cancel(p.id, p.orderRef), /activadas: 2/);
    assert.equal((await ord.getOrder(p.id, db))!.order!.totalUnits, 3); // la historia sigue disponible
  });

  await t.test("separación: ningún código privado aparece en órdenes, auditoría ni archivos", async () => {
    const d = (await ord.getOrder(first.id, db))!, f = rules.orderPublicFiles(d.order!, false), pdf = await renderOrderPdf(d.order!);
    const stored = JSON.stringify(await db.productionOrder.findMany({ where: { productionBatchId: M.batchId } })) + JSON.stringify(await db.adminAuditLog.findMany({ where: { entityType: "ProductionOrder" } }));
    const doc = readPdf(pdf.bytes), everything = [stored, JSON.stringify(d), f.json.text, f.csv!.text, JSON.stringify(doc), Buffer.from(pdf.bytes).toString("latin1")].join("\n").toUpperCase();
    assert.ok(everything.includes(M.codes.find(c => c.publicCode === d.order!.units[0].publicCode)!.publicCode));
    const { hashActivationCode } = require("../../lib/pet/codes") as typeof import("../../lib/pet/codes");
    for (const c of M.codes) {
      const plain = c.activationCode.replace(/[^A-Z0-9]/gi, "").toUpperCase(); assert.equal(plain.length, 16);
      assert.ok(!everything.includes(plain) && !everything.includes(c.activationCode.toUpperCase()) && !everything.includes(hashActivationCode(c.activationCode).toUpperCase()));
    }
    const { mentionsPrivateCode } = rules;
    for (const c of M.codes) for (const v of [c.activationCode, c.activationCode.toLowerCase(), c.activationCode.match(/.{4}/g)!.join("-"), `Código ${c.activationCode}.`]) assert.equal(mentionsPrivateCode(v), true);
    await fails(issue(M.batchId, [1], { notes: `Código ${M.codes[0].activationCode}` }), /código privado/);
    // El archivo privado completo no puede guardarse como orden ni forzándolo en la base.
    const row = await db.productionOrder.findUniqueOrThrow({ where: { id: first.id } }); const { id: _id, ...copy } = row; void _id;
    await assert.rejects(db.productionOrder.create({ data: { ...copy, requestKey: randomUUID(), orderRef: "OF-PRIVADA", sha256: "c".repeat(64), orderText: M.csv } }), /public_only/);
    // Los QR del PDF guardado son los de sus unidades.
    const qrs = doc.pages.flatMap(p => p.groups.filter(g => g.k === 1).map(g => { const r = rebuild(g.rects); return decodeQr(r.size, r.grid).text; }));
    assert.deepEqual(qrs, d.order!.units.map(u => u.qrUrl));
  });

  await t.test("sin interbloqueos: emisiones, cancelaciones, activaciones, cambios de SKU y recepciones a la vez", async () => {
    const L = await lot([{ skuId: A.id, quantity: 60 }, { skuId: B.id, quantity: 20 }]);
    const errors: string[] = []; let issuedCount = 0, cancelledCount = 0, claimed = 0;
    const { ProductionError } = core; const unexpected: string[] = [];
    // Solo se tolera un rechazo de negocio conocido, por tipo Y mensaje. Cualquier otro error (interbloqueo, tiempo agotado, error
    // interno de Prisma) hace fallar la prueba: el reintento del operador no puede ocultarlo.
    const KNOWN = [/^La orden no puede emitirse/, /^El lote o la ficha de un SKU cambió desde que revisaste la orden/, /^El SKU no puede cambiar: unidades .* comprometidas en /,
      /^Las unidades cambiaron desde la vista previa/, /^No hay unidades elegibles/, /^La orden ya no puede cancelarse/];
    const tolerate = async (p: Promise<unknown>) => { try { await p; } catch (e) { if (!(e instanceof ProductionError) || !KNOWN.some(k => k.test((e as Error).message))) unexpected.push(`${(e as Error).name}: ${(e as Error).message}`); errors.push(String((e as Error).message) + JSON.stringify((e as { issues?: unknown }).issues ?? "") + JSON.stringify((e as { meta?: unknown }).meta ?? "")); } };
    const pick = (n: number, seed: number) => [...new Set(range(0, n - 1).map(i => ((i * 7 + seed * 13) % 60) + 1))];
    const jobs: Promise<unknown>[] = [];
    for (let i = 0; i < 24; i++) {
      // Como un operador real: si el estado cambió mientras revisaba, vuelve a revisar y reintenta.
      jobs.push((async () => {
        for (let n = 0; n < 20; n++) {
          let o: Awaited<ReturnType<typeof issue>> | null = null;
          await tolerate((async () => { o = await issue(L.batchId, pick(6, i)); issuedCount++; })());
          if (o) { const { id, orderRef } = o as Awaited<ReturnType<typeof issue>>; if (i % 4) { await tolerate(cancel(id, orderRef).then(() => { cancelledCount++; })); } return; }
        }
      })());
      if (i < 12) { const c = L.codes[i * 5]; jobs.push(tolerate(repo.claimTag(TUTOR, { ...c, newPet: { name: `Ficticia ${i}`, species: "Perro" } }, db).then(() => { claimed++; }))); }
      jobs.push(tolerate((async () => {
        const sel = { mode: "serials" as const, serials: pick(5, i + 3).reverse() }, target = i % 2 ? A.id : B.id;
        const p = await core.previewSkuAssignment(L.batchId, sel, target, db);
        await core.applySkuAssignment({ batchId: L.batchId, selection: sel, targetSkuId: target, token: p.token, actorUserId: SA.userId }, db);
      })()));
      if (i % 6 === 0) jobs.push(tolerate(station.recordReception({ batchId: L.batchId, receivedQuantity: 0, notes: null, actorUserId: SA.userId }, db)));
    }
    await Promise.all(jobs);
    assert.deepEqual(unexpected, []);
    // Invariantes: ninguna unidad en dos órdenes vigentes y cada orden coincide con sus unidades.
    const dup = await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM (SELECT x."unitId" FROM "ProductionOrderUnit" x JOIN "ProductionOrder" o ON o.id = x."orderId" AND o.status = 'ISSUED' GROUP BY 1 HAVING count(*) > 1) d`;
    assert.equal(Number(dup[0].n), 0);
    const issued = await db.productionOrder.findMany({ where: { productionBatchId: L.batchId }, include: { units: true } });
    assert.ok(issuedCount > 0 && cancelledCount > 0 && claimed > 0, `${issuedCount}/${cancelledCount}/${claimed}`);
    for (const o of issued) { const d = (await ord.getOrder(o.id, db))!; assert.deepEqual(d.order!.units.map(u => u.serial).sort((a, b) => a - b), o.units.map(u => u.serial).sort((a, b) => a - b)); }
    assert.equal(issuedCount, issued.length); assert.equal(cancelledCount, issued.filter(o => o.status === "CANCELLED").length); // ninguna cancelación falló en silencio
    t.diagnostic(`${issuedCount} emitidas, ${cancelledCount} canceladas, ${claimed} activaciones, ${errors.length} rechazos controlados`);
  });

  await t.test("una activación no espera a una emisión que aguarda el segundo siguiente", async () => {
    const L = await lot([{ skuId: A.id, quantity: 8 }]);
    const inputs = await Promise.all(range(1, 5).map(i => req(L.batchId, [i])));
    const all = Promise.all(inputs.map(i => ord.issueOrder(i, db))); // mismo lote y segundo: hacen fila de a 1 s
    await new Promise(r => setTimeout(r, 400));
    const t0 = performance.now(); await repo.claimTag(TUTOR, { ...L.codes[7], newPet: { name: "Rápida", species: "Gato" } }, db);
    const ms = performance.now() - t0; assert.ok(ms < 900, `${ms} ms`);
    assert.equal(new Set((await all).map(o => o.orderRef)).size, 5);
  });

  await t.test("1.000 unidades en una orden", async () => {
    const L = await lot([{ skuId: A.id, quantity: 1000 }]); const input = await req(L.batchId, null);
    const t0 = performance.now(); const o = await ord.issueOrder(input, db); const ms = Math.round(performance.now() - t0);
    assert.equal(o.totalUnits, 1000); assert.ok(ms < 30_000); t.diagnostic(`emisión de 1.000 unidades: ${ms} ms`);
    assert.ok((await ord.getOrder(o.id, db))!.order);
  });

  await t.test("PostgreSQL no registró ningún interbloqueo en toda la prueba (con control positivo del contador)", async () => {
    // Control: un interbloqueo provocado a propósito debe aparecer en el contador; si no, el cero anterior no probaría nada.
    const L = await lot([{ skuId: A.id, quantity: 2 }]); const [u1, u2] = await db.productUnit.findMany({ where: { batchId: L.batchId }, orderBy: { serial: "asc" } });
    const cross = (a: string, b: string) => db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "ProductUnit" WHERE id = ${a} FOR UPDATE`; await new Promise(r => setTimeout(r, 300));
      await tx.$queryRaw`SELECT id FROM "ProductUnit" WHERE id = ${b} FOR UPDATE`;
    }, { timeout: 20_000 });
    const r = await Promise.allSettled([cross(u1.id, u2.id), cross(u2.id, u1.id)]); assert.equal(r.filter(x => x.status === "rejected").length, 1);
    await new Promise(r => setTimeout(r, 11_000)); // las conexiones inactivas publican sus estadísticas en ≤ 10 s
    assert.equal((await deadlocks()) - deadlocksAtStart, 1, "solo el interbloqueo provocado");
  });

  await t.test("los SKU comerciales no se tocaron y siguen en REFERENCE", async () => {
    const after = await db.productSku.findMany({ where: { id: { startsWith: "sku_pet_" } }, orderBy: { sku: "asc" } });
    assert.deepEqual(after, commercialBefore); assert.equal(after.filter(s => s.specStatus === "REFERENCE").length, 8);
  });
});
