import { checkDisposableDatabaseUrl, selectDisposableDatabase } from "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import type { PrismaClient } from "@prisma/client";
import { decodeQr, pageText, readPdf, rebuild } from "./helpers/pdf-qr";

// SmartNFC Core · E1.8 — paquete de fabricación para proveedores: contenido, integridad, orden parcial, entrega registrada,
// órdenes canceladas, carreras, ausencia de datos privados y cierre de las descargas antiguas.
// Datos 100 % ficticios. Solo PostgreSQL desechable en loopback cuyo nombre incluya "disposable".
const raw = process.env.CORE_TEST_DATABASE_URL;
const allowed = checkDisposableDatabaseUrl(raw, { requireNameIncludes: "disposable" }).ok;
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const utf8 = (b: Uint8Array) => Buffer.from(b).toString("utf8");

/** Abre el paquete y comprueba el manifiesto como lo haría un tercero: todos los archivos, sus tamaños y sus huellas. */
function open(bytes: Uint8Array) {
  const all = unzipSync(bytes), roots = new Set(Object.keys(all).map(k => k.split("/")[0])); assert.equal(roots.size, 1);
  const root = [...roots][0], files = Object.fromEntries(Object.entries(all).map(([k, v]) => [k.slice(root.length + 1), v]));
  const manifest = JSON.parse(utf8(files["MANIFIESTO.json"])) as import("../../lib/production/order-package").PackageManifest;
  assert.deepEqual(Object.keys(files).sort(), ["MANIFIESTO.json", ...manifest.files.map(f => f.path)].sort(), "ni archivos de más ni de menos");
  for (const f of manifest.files) { assert.equal(sha(files[f.path]), f.sha256, f.path); assert.equal(files[f.path].length, f.bytes); }
  return { root, files, manifest };
}
const urlsOf = (pdf: Uint8Array) => readPdf(pdf).pages.flatMap(p => p.groups.filter(g => g.k === 1).map(g => { const q = rebuild(g.rects); return decodeQr(q.size, q.grid).text; }));
const dataRows = (csv: Uint8Array) => utf8(csv).replace(/^\uFEFF/, "").split("\r\n").filter(l => l && !l.startsWith("#")).slice(1);

test("E1.8: paquete de fabricación para proveedores", { skip: !allowed, timeout: 600_000 }, async t => {
  selectDisposableDatabase(raw, { requireNameIncludes: "disposable" });
  process.env.PET_ACTIVATION_PEPPER = "pepper-solo-para-pruebas-locales-0123456789";
  process.env.PET_ENABLED = "1";
  process.env.VERCEL_ENV = "production"; // reglas reales de producción sobre la base desechable
  let session: { user: { id: string; companyId: string } } | null = null;
  require("next-auth"); require.cache[require.resolve("next-auth")]!.exports = { getServerSession: async () => session };
  require("next/cache"); require.cache[require.resolve("next/cache")]!.exports = { revalidatePath: () => undefined };
  const { prisma: db } = require("../../lib/prisma") as { prisma: PrismaClient };
  const core = require("../../lib/production/identity") as typeof import("../../lib/production/identity");
  const nb = require("../../lib/production/new-batch") as typeof import("../../lib/production/new-batch");
  const mo = require("../../lib/production/manufacturing-order") as typeof import("../../lib/production/manufacturing-order");
  const rules = require("../../lib/production/order-rules") as typeof import("../../lib/production/order-rules");
  const ord = require("../../lib/production/orders") as typeof import("../../lib/production/orders");
  const pkg = require("../../lib/production/order-package") as typeof import("../../lib/production/order-package");
  const pm = require("../../lib/production/pet-manifest") as typeof import("../../lib/production/pet-manifest");
  const inv = require("../../lib/pet/inventory") as typeof import("../../lib/pet/inventory");
  const repo = require("../../lib/pet/repo") as typeof import("../../lib/pet/repo");
  const { hashActivationCode } = require("../../lib/pet/codes") as typeof import("../../lib/pet/codes");
  const act = require("../../app/superadmin/produccion/order-actions") as typeof import("../../app/superadmin/produccion/order-actions");
  const masc = require("../../app/superadmin/mascotas/actions") as typeof import("../../app/superadmin/mascotas/actions");

  const [conn] = await db.$queryRaw<{ d: string; h: string | null }[]>`SELECT current_database() AS d, inet_server_addr()::text AS h`;
  assert.match(conn.d, /disposable/); assert.ok(conn.h === "127.0.0.1/32" || conn.h === "::1/128", `servidor ${conn.h}`);

  const sfx = randomUUID().slice(0, 8);
  const mk = async (name: string, role: "SUPERADMIN" | "COMPANY_OWNER") => {
    const c = await db.company.create({ data: { name: `Paquete ${name} ${sfx}` } });
    return { userId: (await db.user.create({ data: { companyId: c.id, email: `paquete-${name}-${sfx}@example.test`, role } })).id, companyId: c.id };
  };
  const SA = await mk("root", "SUPERADMIN"), OWNER = await mk("owner", "COMPANY_OWNER");
  const as = (u: typeof SA | null) => { session = u && { user: { id: u.userId, companyId: u.companyId } }; };
  const sku = (code: string, mm: number) => db.productSku.create({ data: { sku: `${code}-${sfx}`.toUpperCase(), name: `Modelo ficticio ${code}`, line: "PET", widthMm: mm, heightMm: mm,
    material: "Material ficticio", chipModel: "Chip ficticio", specStatus: "CONFIRMED", attributes: {} } });
  const A = await sku("PAQA", 30), B = await sku("PAQB", 27), QR = { [A.sku]: 14, [B.sku]: 12 };
  const lot = async (lines: { skuId: string; quantity: number }[]) => {
    const r = await nb.createCommercialBatch({ line: "PET", label: `Lote ficticio ${sfx} ${randomUUID().slice(0, 4)}`, lines, requestKey: randomUUID(), actorUserId: SA.userId }, db);
    assert.ok(r.status === "created");
    await nb.confirmPrivateFile({ batchId: r.batchId, fileSha256: r.privateFile.sha256, actorUserId: SA.userId }, db);
    const codes = r.privateFile.csv.split(/\r?\n/).filter(l => l.startsWith(r.ref)).map(l => ({ publicCode: l.split(",")[2], activationCode: l.split(",")[3] }));
    assert.equal(codes.length, r.unitCount);
    return { batchId: r.batchId, ref: r.ref, codes, privateSha256: r.privateFile.sha256 };
  };
  const issue = async (batchId: string, serials: number[] | null) => {
    const snap = (await core.getOrderSnapshot(batchId, db))!, selection = { selection: serials ? { scope: "serials" as const, serials } : { scope: "all" as const } };
    return ord.issueOrder({ batchId, requestKey: randomUUID(), selection, print: mo.DEFAULT_PRINT, qrMmBySku: QR, supplier: "Taller ficticio", notes: "Prueba ñandú",
      reviewed: await rules.reviewToken(snap, mo.evaluateSelection(snap, selection), QR), actorUserId: SA.userId }, db);
  };
  const release = (id: string, hooks = {}) => ord.releaseOrderPackage({ id, actorUserId: SA.userId }, db, hooks);
  const cancel = (id: string, orderRef: string, handedOff: boolean) => ord.cancelOrder({ id, confirmRef: orderRef, reason: "Cambio de proveedor ficticio", confirmed: true, handedOff, actorUserId: SA.userId }, db);
  const trail = async (id: string) => ({ handedOff: !!(await db.productionOrder.findUniqueOrThrow({ where: { id } })).handedOffAt,
    handoffs: await db.adminAuditLog.count({ where: { entityId: id, action: "PRODUCTION_ORDER_HANDOFF" } }), packages: await db.adminAuditLog.findMany({ where: { entityId: id, action: "PRODUCTION_ORDER_PACKAGE" }, orderBy: { createdAt: "asc" } }) });
  const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

  // Lote de 100 unidades: 1–60 del modelo A y 61–100 del modelo B. La orden parcial toma 51–70 (10 de cada uno).
  const L = await lot([{ skuId: A.id, quantity: 60 }, { skuId: B.id, quantity: 40 }]);
  const partial = await issue(L.batchId, range(51, 70));
  let partialZip: Uint8Array | null = null;

  await t.test("permisos: descargar el paquete exige SUPERADMIN y no registra nada", async () => {
    for (const who of [null, OWNER]) { as(who); assert.deepEqual(await act.packageOrderAction(partial.id), { ok: false, error: "Permisos insuficientes." }); }
    as(SA); assert.equal((await act.packageOrderAction("x'; DROP")).ok, false); assert.equal((await act.packageOrderAction("noexiste")).ok, false);
    assert.deepEqual(await trail(partial.id), { handedOff: false, handoffs: 0, packages: [] });
  });

  await t.test("orden parcial de un lote de 100: el paquete contiene solo sus 20 unidades, con manifiesto íntegro", async () => {
    const r = await act.packageOrderAction(partial.id); assert.ok(r.ok);
    partialZip = r.package.bytes; assert.equal(r.package.sha256, sha(partialZip)); assert.equal(r.package.filename, `${partial.orderRef}-paquete.zip`);
    const { root, files, manifest } = open(partialZip), order = (await ord.getOrder(partial.id, db))!.order!;
    assert.equal(root, partial.orderRef);
    assert.deepEqual(Object.keys(files).sort(), ["INSTRUCCIONES.txt", "MANIFIESTO.json", "especificaciones.csv", "orden.pdf", `planchas/${A.sku}.pdf`, `planchas/${B.sku}.pdf`, "unidades.csv"].sort());
    assert.deepEqual(manifest.order, { ref: partial.orderRef, revision: 1, issuedAt: order.issuedAt, supplier: "Taller ficticio", sha256: partial.sha256 });
    assert.equal(manifest.batch.ref, L.ref); assert.equal(manifest.totalUnits, 20); assert.equal(manifest.demo, false);
    assert.deepEqual(manifest.skus, [{ sku: A.sku, quantity: 10, serials: "51-60", qrMm: 14 }, { sku: B.sku, quantity: 10, serials: "61-70", qrMm: 12 }]);
    // Cada plancha, decodificada por un lector independiente, trae exactamente las unidades de su modelo y ninguna imagen.
    for (const s of [A, B]) {
      const pdf = files[`planchas/${s.sku}.pdf`]; assert.equal(readPdf(pdf).images, 0);
      assert.deepEqual(urlsOf(pdf), order.units.filter(u => u.sku === s.sku).map(u => u.qrUrl)); assert.equal(manifest.files.find(f => f.sku === s.sku)!.units, 10);
    }
    const cover = readPdf(files["orden.pdf"]); assert.equal(urlsOf(files["orden.pdf"]).length, 0); assert.ok(cover.pages.map(pageText).join("\n").includes(partial.sha256));
    assert.equal(dataRows(files["unidades.csv"]).length, 20); assert.ok(order.units.every(u => utf8(files["unidades.csv"]).includes(u.publicCode)));
    const spec = dataRows(files["especificaciones.csv"]).map(l => l.split(",")); assert.deepEqual(spec.map(c => [c[0], c[2], c[3], c[4], c[5], c[7], c[9]]), [[A.sku, "30", "30", "Material ficticio", "Chip ficticio", "10", "14"], [B.sku, "27", "27", "Material ficticio", "Chip ficticio", "10", "12"]]);
    const readme = utf8(files["INSTRUCCIONES.txt"]); for (const x of [partial.orderRef, "20 unidades", "Prueba ñandú", "50 mm", ...manifest.files.slice(1).map(f => f.path)]) assert.ok(readme.includes(x), x);
    // Las otras 80 unidades del lote no aparecen en ninguna parte.
    const everything = Object.values(files).map(f => Buffer.from(f).toString("latin1")).join("\n") + urlsOf(files[`planchas/${A.sku}.pdf`]).join() + urlsOf(files[`planchas/${B.sku}.pdf`]).join();
    const mine = new Set(order.units.map(u => u.publicCode)), others = L.codes.filter(c => !mine.has(c.publicCode)); assert.equal(others.length, 80);
    for (const c of others) assert.ok(!everything.includes(c.publicCode));
  });

  await t.test("el ZIP lo abre una herramienta ajena al proyecto y conserva las huellas", () => {
    const dir = mkdtempSync(join(tmpdir(), "paquete-e18-"));
    try {
      writeFileSync(join(dir, "p.zip"), partialZip!);
      const out = execFileSync("python", ["-I", "-c", "import zipfile,hashlib,json,sys\nz=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None\nprint(json.dumps({i.filename:[hashlib.sha256(z.read(i)).hexdigest(),list(i.date_time)] for i in z.infolist()}))", join(dir, "p.zip")]).toString();
      const seen = JSON.parse(out) as Record<string, [string, number[]]>, { root, manifest } = open(partialZip!);
      for (const f of manifest.files) assert.equal(seen[`${root}/${f.path}`][0], f.sha256);
      for (const [, date] of Object.values(seen)) assert.deepEqual(date.slice(3), [12, 0, 0]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  await t.test("entrega registrada según E1.7: una sola entrega, cada descarga con su huella, bytes idénticos", async () => {
    const again = await release(partial.id); assert.equal(sha(again.bytes), sha(partialZip!));
    const x = await trail(partial.id); assert.equal(x.handedOff, true); assert.equal(x.handoffs, 1); assert.equal(x.packages.length, 2);
    for (const a of x.packages) { assert.equal(a.actorUserId, SA.userId); assert.deepEqual(JSON.parse(a.metadata!).package, { filename: again.filename, sha256: again.sha256, bytes: again.bytes.length }); }
    assert.deepEqual((await ord.getOrder(partial.id, db))!.history.filter(h => h.packageSha256).map(h => h.packageSha256), [again.sha256, again.sha256]);
    // Si no puede dejarse constancia, no hay paquete.
    const R = await issue(L.batchId, range(1, 3));
    await assert.rejects(release(R.id, { beforeCommit: async () => { throw new Error("corte simulado"); } }), /corte simulado/);
    assert.deepEqual(await trail(R.id), { handedOff: false, handoffs: 0, packages: [] });
  });

  await t.test("usa solo la instantánea: cambiar el catálogo y el resto del lote no altera ni un byte", async () => {
    await db.productSku.update({ where: { id: A.id }, data: { name: "Otro nombre", widthMm: 25, material: "Otro material" } });
    assert.equal((await release(partial.id)).sha256, sha(partialZip!));
    await db.productSku.update({ where: { id: A.id }, data: { name: A.name, widthMm: 30, material: A.material } });
    const tz = process.env.TZ; // ni la zona horaria del servidor
    try { for (const z of ["Pacific/Kiritimati", "America/Santiago", "UTC"]) { process.env.TZ = z; assert.equal((await pkg.buildOrderPackage((await ord.getOrder(partial.id, db))!.order!)).sha256, sha(partialZip!), z); } }
    finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
  });

  await t.test("una orden alterada en la base no entrega paquete", async () => {
    const o = await issue(L.batchId, range(4, 6)), { orderText } = await db.productionOrder.findUniqueOrThrow({ where: { id: o.id } });
    const write = (text: string) => db.$transaction([db.$executeRaw`SET LOCAL session_replication_role = replica`, db.$executeRaw`UPDATE "ProductionOrder" SET "orderText" = ${text} WHERE id = ${o.id}`]);
    await write(orderText.replace("Taller ficticio", "Taller alterado"));
    await assert.rejects(release(o.id), /no coincide con su huella/); assert.equal((await trail(o.id)).handedOff, false);
    await write(orderText); await release(o.id);
  });

  await t.test("orden cancelada: ni paquete, ni planchas, ni CSV; su historial sigue disponible", async () => {
    const o = await issue(L.batchId, range(7, 10)), before = await release(o.id), audits = (await trail(o.id)).packages.length;
    await cancel(o.id, o.orderRef, true);
    await assert.rejects(release(o.id), /cancelada/); const r = await act.packageOrderAction(o.id); assert.ok(!r.ok); assert.match(r.error, /cancelada/);
    assert.equal((await trail(o.id)).packages.length, audits);
    const d = (await ord.getOrder(o.id, db))!, f = rules.orderPublicFiles(d.order!, true);
    assert.equal(f.csv, null); assert.equal(sha(Buffer.from(f.json.text)), sha(Buffer.from((await db.productionOrder.findUniqueOrThrow({ where: { id: o.id } })).orderText)));
    for (const opts of [{}, { onlySku: A.sku }]) { const pdf = await renderCancelled(d.order!, opts); assert.equal(urlsOf(pdf.bytes).length, 0); for (const p of readPdf(pdf.bytes).pages) assert.match(pageText(p), /ORDEN CANCELADA — NO FABRICAR/); }
    assert.ok(d.history.some(h => h.packageSha256 === before.sha256) && d.history.some(h => h.action === "PRODUCTION_ORDER_CANCEL"));
    // Cancelada sin entregar: tampoco queda marcada como entregada por intentar descargarla.
    const n = await issue(L.batchId, range(11, 12)); await cancel(n.id, n.orderRef, false); await assert.rejects(release(n.id), /cancelada/); assert.equal((await trail(n.id)).handedOff, false);
  });
  async function renderCancelled(order: import("../../lib/production/manufacturing-order").ManufacturingOrder, o: object) {
    return (require("../../lib/production/order-pdf") as typeof import("../../lib/production/order-pdf")).renderOrderPdf(order, { ...o, cancelled: true });
  }

  await t.test("paquete y cancelación simultáneos: o se entrega y queda retenida, o se cancela y no hay paquete", async () => {
    for (let i = 0; i < 10; i++) {
      const o = await issue(L.batchId, [20 + i]);
      const pack = release(o.id), stop = new Promise(r => setTimeout(r, i * 15)).then(() => cancel(o.id, o.orderRef, false));
      const [p, c] = await Promise.allSettled([pack, stop]), x = await trail(o.id), row = await db.productionOrder.findUniqueOrThrow({ where: { id: o.id } });
      assert.equal(p.status === "fulfilled", x.packages.length === 1); assert.equal(x.handedOff, p.status === "fulfilled");
      assert.notEqual(p.status, c.status, "exactamente uno de los dos"); assert.equal(row.status, c.status === "fulfilled" ? "CANCELLED" : "ISSUED");
    }
    const o = await issue(L.batchId, [40]); // orden forzado: la cancelación entra después de armar y antes de registrar
    const raced = { ...db, $transaction: async (...a: Parameters<typeof db.$transaction>) => { await cancel(o.id, o.orderRef, false); return (db.$transaction as (...x: unknown[]) => unknown)(...a); } };
    const proxy = new Proxy(db, { get: (target, k) => (k === "$transaction" ? raced.$transaction : Reflect.get(target, k)) }) as PrismaClient;
    await assert.rejects(ord.releaseOrderPackage({ id: o.id, actorUserId: SA.userId }, proxy), /cancelada/); assert.equal((await trail(o.id)).handedOff, false);
  });

  await t.test("ningún archivo contiene códigos privados, sus huellas, claves ni datos personales", async () => {
    const { files, manifest } = open(partialZip!);
    const texts = Object.entries(files).map(([k, v]) => (k.endsWith(".pdf") ? Buffer.from(v).toString("latin1") + JSON.stringify(readPdf(v)) + urlsOf(v).join("\n") : utf8(v))), all = texts.join("\n").toUpperCase(), compact = all.replace(/[^A-Z0-9]/g, "");
    assert.ok(all.includes(L.codes[50].publicCode.toUpperCase()) || L.codes.some(c => all.includes(c.publicCode)), "control positivo");
    for (const c of L.codes) {
      const plain = c.activationCode.replace(/[^A-Z0-9]/gi, "").toUpperCase(); assert.equal(plain.length, 16);
      assert.ok(!compact.includes(plain)); assert.ok(!all.includes(hashActivationCode(c.activationCode).toUpperCase()));
    }
    for (const s of [process.env.PET_ACTIVATION_PEPPER!, L.privateSha256, SA.userId, SA.companyId, `paquete-root-${sfx}@example.test`, partial.id, L.batchId, "PRIVATE KEY", "CODIGO_PRIVADO", "ACTIVATIONCODE", "POSTGRES"]) assert.ok(!all.includes(s.toUpperCase()), s);
    // Toda cadena de 64 hexadecimales es una de las huellas declaradas (archivos, orden o manifiesto del lote).
    const known = new Set([manifest.order.sha256, manifest.batch.manifestSha256, ...manifest.files.map(f => f.sha256)].map(x => x.toUpperCase()));
    for (const [h] of Object.entries(files).filter(([k]) => !k.endsWith(".pdf")).map(([, v]) => utf8(v)).join("\n").toUpperCase().matchAll(/\b[0-9A-F]{64}\b/g)) assert.ok(known.has(h), h);
    // Un código privado que llegara a un dato del lote impide la entrega.
    await db.productSku.update({ where: { id: B.id }, data: { material: `Lote ${L.codes[0].activationCode}` } });
    await assert.rejects(issue(L.batchId, [99]), /código privado/);
    await db.productSku.update({ where: { id: B.id }, data: { material: B.material } });
  });

  await t.test("descargas antiguas: un lote comercial registrado no entrega direcciones; LAB e históricos conservan lo suyo", async () => {
    as(SA);
    const pb = await db.productionBatch.findUniqueOrThrow({ where: { id: L.batchId } });
    const r = await masc.exportBatch(pb.petTagBatchId!); assert.ok(r.ok);
    assert.match(r.filename, /-consulta-interna\.csv$/); assert.ok(r.csv.includes(inv.INTERNAL_EXPORT_NOTICE)); assert.doesNotMatch(r.csv, /https?:|url_/);
    assert.equal(dataRows(Buffer.from(r.csv)).length, 100); assert.equal(pm.parsePetPublicCsv(r.csv).ok, false, "no sirve para rehacer el manifiesto");
    const tag = await db.petTag.findFirstOrThrow({ where: { batchId: pb.petTagBatchId! } }), png = await masc.downloadTagQr(tag.id); assert.ok(png.ok); assert.match(png.filename, /-MUESTRA-INTERNA\.png$/);
    const ida = require("../../app/superadmin/produccion/identity-actions") as typeof import("../../app/superadmin/produccion/identity-actions");
    assert.ok((await ida.regenerateManifestAction(L.batchId)).ok); assert.equal(await db.adminAuditLog.count({ where: { action: "PRODUCTION_MANIFEST_EXPORT", entityId: L.batchId } }), 1);
    // Histórico sin registrar: conserva el formato con direcciones, porque es lo que permite registrarlo.
    const old = await repo.createTagBatchWithId({ label: `Histórico ${sfx}`, quantity: 3, kind: "COMMERCIAL", createdByUserId: SA.userId }, db);
    const h = await masc.exportBatch(old.batchId); assert.ok(h.ok); assert.ok(h.csv.includes(inv.INTERNAL_EXPORT_NOTICE)); assert.equal(h.csv.match(/\uFEFF/g)!.length, 1);
    const parsed = pm.parsePetPublicCsv(h.csv); assert.ok(parsed.ok); const m = await pm.createManifest(parsed.value);
    await core.importPetManifest({ manifestText: pm.serializeManifest(m), approvedSha256: m.sha256, actorUserId: SA.userId }, db);
    const h2 = await masc.exportBatch(old.batchId); assert.ok(h2.ok); assert.doesNotMatch(h2.csv, /https?:/);
    assert.equal(await db.adminAuditLog.count({ where: { action: "PET_BATCH_EXPORT", entityId: old.batchId } }), 2);
    const prev = process.env.VERCEL_ENV; delete process.env.VERCEL_ENV;
    try {
      const lab = await repo.createTagBatchWithId({ label: `Lab ${sfx}`, quantity: 2, kind: "LAB", createdByUserId: SA.userId }, db);
      const e = await masc.exportBatch(lab.batchId); assert.ok(e.ok); assert.equal(e.csv, (await inv.exportBatchPublic(lab.batchId, db)).csv); assert.equal(await db.adminAuditLog.count({ where: { action: "PET_BATCH_EXPORT", entityId: lab.batchId } }), 0);
    } finally { process.env.VERCEL_ENV = prev; }
  });

  await t.test("ninguna pantalla genera planchas fuera de una orden", () => {
    const out = (() => { try { return execFileSync("git", ["grep", "-l", "-E", "renderSheetPdf|drawQrPages|computeLayout\\("], { encoding: "utf8" }); } catch { return ""; } })();
    assert.deepEqual(out.split("\n").filter(f => f.startsWith("app/") || f.startsWith("components/")), []);
  });

  await t.test("1.000 unidades: el paquete cabe en una respuesta del servidor", async () => {
    const big = await lot([{ skuId: A.id, quantity: 1000 }]), o = await issue(big.batchId, null), p = await release(o.id);
    assert.equal(open(p.bytes).manifest.totalUnits, 1000); assert.ok(p.bytes.length < 4_000_000, String(p.bytes.length));
  });
});
