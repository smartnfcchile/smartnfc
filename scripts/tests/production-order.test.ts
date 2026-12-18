import "./helpers/test-database";
// SmartNFC Core · P2b — orden de fabricación por SKU (módulos puros, sin base de datos). Datos 100 % ficticios.
// Los QR de cada PDF se DECODIFICAN con un decodificador independiente (helpers/pdf-qr.ts), no con la librería que los codifica.
import { fakePublicCsv } from "./helpers/production-fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeQr, pageText, readPdf, rebuild } from "./helpers/pdf-qr";
import { createManifest, parsePetPublicCsv, sha256Hex, type Manifest } from "../../lib/production/pet-manifest";
import { mmToPt } from "../../lib/production/qr-sheet";
import {
  DEFAULT_PRINT, DEMO_MARK, buildOrder, buildProductionCsv, canonicalOrderText, compareOrderWithSnapshot, compressSerials, evaluateSelection,
  parseOrder, parseSerialList, pieceFitWarning, safeSheetText, serializeOrder,
  type ManufacturingOrder, type OrderSnapshot, type SkuSpec,
} from "../../lib/production/manufacturing-order";
import { renderOrderPdf } from "../../lib/production/order-pdf";
import { PDFDocument, StandardFonts, type PDFFont } from "pdf-lib";

let fonts: { regular: PDFFont; bold: PDFFont } | null = null;
test.before(async () => {
  const d = await PDFDocument.create();
  fonts = { regular: await d.embedFont(StandardFonts.Helvetica), bold: await d.embedFont(StandardFonts.HelveticaBold) };
});

const SKUS: SkuSpec[] = [
  ["PET-PRE-GH", "Chapita Pet premium · gato hembra", 27], ["PET-PRE-GM", "Chapita Pet premium · gato macho", 27],
  ["PET-PRE-PH", "Chapita Pet premium · perro hembra", 30], ["PET-PRE-PM", "Chapita Pet premium · perro macho", 30],
  ["PET-STD-GH", "Chapita Pet estándar · gato hembra", 25], ["PET-STD-GM", "Chapita Pet estándar · gato macho", 25],
  ["PET-STD-PH", "Chapita Pet estándar · perro hembra", 30], ["PET-STD-PM", "Chapita Pet estándar · perro macho", 30],
].map(([sku, name, d]) => ({ id: `id_${String(sku).toLowerCase()}`, sku: sku as string, name: name as string, line: "PET", widthMm: d as number, heightMm: d as number,
  material: null, chipModel: null, specStatus: "REFERENCE" as const, active: true }));
const skuId = (code: string) => SKUS.find(s => s.sku === code)!.id;

/** Distribución de demostración 20/20/20/20/5/5/5/5, intercalada (números no correlativos por SKU). */
function demoSku(serial: number) {
  const plan = ["PET-STD-PM", "PET-STD-PH", "PET-STD-GM", "PET-STD-GH"];
  const pre = ["PET-PRE-PM", "PET-PRE-PH", "PET-PRE-GM", "PET-PRE-GH"];
  const i = serial - 1, block = Math.floor(i / 10) % 10;
  return block < 8 ? plan[i % 4] : pre[i % 4] ?? plan[0];
}

async function manifest(count: number, seed: number): Promise<Manifest> {
  const parsed = parsePetPublicCsv((await fakePublicCsv(count, seed)).csv);
  if (!parsed.ok) throw new Error(parsed.errors[0].message);
  return createManifest(parsed.value);
}
function snapshotFrom(m: Manifest, opts: { sku?: (serial: number) => string | null; status?: (serial: number) => string; skus?: SkuSpec[]; demo?: boolean } = {}): OrderSnapshot {
  return {
    demo: opts.demo ?? true,
    batch: { id: "batch_fake", ref: m.batch.ref, label: m.batch.label, line: "PET", unitCount: m.unitCount, manifestSha256: m.sha256, manifestVersion: 1, origin: m.origin, manifestMatches: true },
    skus: opts.skus ?? SKUS,
    units: m.units.map(u => {
      const code = opts.sku ? opts.sku(u.serial) : demoSku(u.serial);
      return { serial: u.serial, publicCode: u.publicCode, skuId: code ? skuId(code) : null, productionStatus: "REGISTERED", sourceStatus: opts.status?.(u.serial) ?? "UNASSIGNED" };
    }),
  };
}
const ISSUED = "2026-12-15T20:00:00.000Z";
const QR_BY_SKU = { "PET-STD-GM": 16, "PET-STD-GH": 16, "PET-PRE-GM": 18, "PET-PRE-GH": 18 } as Record<string, number>;
const build = (snapshot: OrderSnapshot, extra: Partial<Parameters<typeof buildOrder>[0]> = {}) =>
  buildOrder({ snapshot, selection: { selection: { scope: "all" } }, print: DEFAULT_PRINT, qrMmBySku: QR_BY_SKU, issuedAt: ISSUED, manufacturer: "Fabricante ficticio", notes: "Prueba automatizada", ...extra });

/**
 * Verifica el PDF completo: portada(s) con resumen y huellas; luego, por cada SKU en orden, cada QR decodificado de forma
 * independiente coincide con la URL QR de la unidad de la orden, en el orden de la orden, con su número debajo,
 * el tamaño físico del QR de ese SKU, zona de silencio libre, negro 100 % K y ninguna imagen.
 */
function verifyOrderPdf(bytes: Uint8Array, order: ManufacturingOrder, onlySku?: string) {
  if (!fonts) throw new Error("fuentes no cargadas");
  const { pages, latin, images } = readPdf(bytes);
  assert.equal(images, 0, "sin imágenes rasterizadas");
  assert.doesNotMatch(latin, /codigo_privado|privateCode|activationCode/i);
  const qrPages = pages.filter(p => p.groups.some(g => g.k === 1));
  const cover = pages.filter(p => !p.groups.some(g => g.k === 1));
  assert.ok(cover.length >= 1, "portada-resumen");
  const coverText = cover.map(pageText).join("\n");
  assert.ok(coverText.includes(order.sha256) && coverText.includes(order.batch.manifestSha256), "portada con ambas huellas");
  assert.ok(coverText.includes(order.orderId), "portada con el identificador de la orden");
  if (order.demo) for (const p of pages) assert.ok(pageText(p).includes(DEMO_MARK), "cada página marcada DEMO — NO FABRICAR");
  for (const p of pages) {
    assert.doesNotMatch(pageText(p), /\?/, "ningún carácter sustituido por «?» (fuera de WinAnsi)");
    const pageW = p.mediaBox[2];
    // Ancho real con las métricas Helvetica (pdf-lib): ningún texto sale del área imprimible.
    for (const t of p.texts) {
      const w = (t.bold ? fonts.bold : fonts.regular).widthOfTextAtSize(t.s, t.size);
      assert.ok(t.size > 0 && t.x >= 0 && t.x + w <= pageW + 0.01, `texto fuera de la página (${(t.x + w).toFixed(1)} > ${pageW}): ${t.s.slice(0, 50)}`);
    }
    assert.match(pageText(p), /sin códigos privados/, "cada página declara la ausencia de códigos privados");
  }
  const skus = onlySku ? order.skus.filter(s => s.sku === onlySku) : order.skus;
  const expected = skus.flatMap(s => order.units.filter(u => u.sku === s.sku).map(u => ({ u, qrMm: s.qrMm, sku: s.sku })));
  let idx = 0;
  for (const page of qrPages) {
    const white = page.groups.filter(g => g.k === 0), black = page.groups.filter(g => g.k === 1);
    assert.equal(white.length, black.length);
    const text = pageText(page);
    for (let i = 0; i < black.length; i++, idx++) {
      const { u, qrMm, sku } = expected[idx];
      assert.ok(text.includes(sku), `${u.label}: la página identifica el SKU ${sku}`);
      const got = rebuild(black[i].rects);
      assert.equal(decodeQr(got.size, got.grid).text, u.qrUrl, `${u.label}: el QR decodificado no coincide con la orden`);
      assert.ok(Math.abs((got.bbox.x1 - got.bbox.x0) - mmToPt(qrMm)) < 0.01, `${u.label}: ${qrMm} mm`);
      const [q] = white[i].rects, quiet = 4 * got.mod;
      for (const [a, b] of [[q.x, got.bbox.x0 - quiet], [q.x + q.w, got.bbox.x1 + quiet], [q.y, got.bbox.y0 - quiet], [q.y + q.h, got.bbox.y1 + quiet]]) assert.ok(Math.abs(a - b) < 0.01, `${u.label}: zona de silencio`);
      for (let j = 0; j < black.length; j++) if (j !== i) for (const r of black[j].rects) assert.ok(r.x >= q.x + q.w || r.x + r.w <= q.x || r.y >= q.y + q.h || r.y + r.h <= q.y, `${u.label}: zona de silencio invadida`);
      for (const t of page.texts) assert.ok(!(t.x > q.x && t.x < q.x + q.w && t.y > q.y && t.y < q.y + q.h), `${u.label}: texto en la zona de silencio`);
      const serial = u.label.slice(u.label.lastIndexOf("-") + 1);
      assert.ok(page.texts.some(t => t.s === serial), `${u.label}: número permanente ${serial} bajo el QR`);
    }
    assert.match(page.raw, /0 0 0 1 k/, "negro 100 % K");
  }
  assert.equal(idx, expected.length, "todas las unidades de la orden, ni una más");
  return { pages: pages.length, coverPages: cover.length };
}

const SAMPLE_DIR = process.env.P2B_SAMPLE_DIR;

test("utilidades: rangos, duplicados y compresión", () => {
  assert.deepEqual(parseSerialList("1-3, 7 2 9-10", 10), { serials: [1, 2, 3, 7, 9, 10], duplicates: [2], errors: [] });
  assert.equal(parseSerialList("0, 5-3, 11, x", 10).errors.length, 4);
  assert.equal(compressSerials([7, 1, 2, 3, 9, 10, 2]), "1-3, 7, 9-10");
});

test("100 unidades, 8 SKU intercalados: agrupación por SKU sin renumerar; QR decodificados; tamaño de QR por modelo", async () => {
  const m = await manifest(100, 11);
  const snap = snapshotFrom(m);
  const { order, evaluation } = await build(snap);
  assert.equal(order.totalUnits, 100); assert.equal(evaluation.excludedCount, 0);
  assert.deepEqual(order.skus.map(s => `${s.sku}:${s.quantity}`), ["PET-PRE-GH:5", "PET-PRE-GM:5", "PET-PRE-PH:5", "PET-PRE-PM:5", "PET-STD-GH:20", "PET-STD-GM:20", "PET-STD-PH:20", "PET-STD-PM:20"]);
  // Numeración permanente: cada unidad conserva el número y el código del manifiesto aprobado.
  const byCode = new Map(m.units.map(u => [u.publicCode, u]));
  for (const u of order.units) { const mu = byCode.get(u.publicCode)!; assert.equal(u.serial, mu.serial); assert.equal(u.label, mu.label); assert.equal(u.qrUrl, mu.qrUrl); assert.equal(u.nfcUrl, mu.nfcUrl); }
  assert.ok(order.skus.find(s => s.sku === "PET-STD-PM")!.serials.includes(","), "números no correlativos dentro de un SKU");
  assert.equal(order.skus.find(s => s.sku === "PET-STD-GM")!.qrMm, 16);
  assert.equal(order.skus.find(s => s.sku === "PET-STD-PM")!.qrMm, 20);
  const pdf = await renderOrderPdf(order);
  const r = verifyOrderPdf(pdf.bytes, order);
  assert.equal(r.pages, pdf.pages);
  // Material y chip pendientes, no definitivos.
  const cover = readPdf(pdf.bytes).pages.slice(0, r.coverPages).map(pageText).join("\n");
  assert.match(cover, /pendiente de validaci/); assert.match(cover, /Referencial/); assert.match(cover, /100 %/);
  if (SAMPLE_DIR) {
    mkdirSync(SAMPLE_DIR, { recursive: true });
    writeFileSync(join(SAMPLE_DIR, pdf.filename), pdf.bytes);
    writeFileSync(join(SAMPLE_DIR, `${order.orderId}.json`), serializeOrder(order));
  }
});

test("PDF de un SKU y de unidades seleccionadas", async () => {
  const m = await manifest(100, 11);
  const { order } = await build(snapshotFrom(m));
  const one = await renderOrderPdf(order, { onlySku: "PET-PRE-GM" });
  verifyOrderPdf(one.bytes, order, "PET-PRE-GM");
  assert.match(one.filename, /PET-PRE-GM\.pdf$/);
  await assert.rejects(renderOrderPdf(order, { onlySku: "PET-XXX-00" }), /no forma parte/);
  const sel = await build(snapshotFrom(m), { selection: { selection: { scope: "serials", serials: [3, 7, 50, 51, 99] } } });
  assert.deepEqual(sel.order.units.map(u => u.serial).sort((a, b) => a - b), [3, 7, 50, 51, 99]);
  verifyOrderPdf((await renderOrderPdf(sel.order)).bytes, sel.order);
  const bySku = await build(snapshotFrom(m), { selection: { selection: { scope: "all" }, skus: ["PET-STD-GH", "PET-PRE-GH"] } });
  assert.deepEqual(bySku.order.skus.map(s => s.sku), ["PET-PRE-GH", "PET-STD-GH"]);
});

test("exclusiones con motivo: sin SKU, SKU deshabilitado, retiradas, activadas, reemplazadas; duplicados y desconocidos", async () => {
  const m = await manifest(40, 12);
  const skus = SKUS.map(s => s.sku === "PET-PRE-GM" ? { ...s, active: false } : s);
  const status = (n: number) => (n === 2 ? "RETIRED" : n === 3 ? "ACTIVE" : n === 4 ? "SUSPENDED" : n === 5 ? "REPLACED" : "UNASSIGNED");
  const sku = (n: number) => (n === 6 || n === 7 ? null : n === 8 ? "PET-PRE-GM" : "PET-STD-PM");
  const snap = snapshotFrom(m, { skus, status, sku });
  const ev = evaluateSelection(snap, { selection: { scope: "serials", serials: [1, 2, 3, 4, 5, 6, 7, 8, 9, 9, 1, 41] } });
  assert.deepEqual(ev.duplicates, [1, 9]); assert.deepEqual(ev.unknown, [41]);
  assert.deepEqual(ev.eligible.map(u => u.serial), [1, 9]);
  assert.deepEqual(Object.fromEntries(ev.excluded.map(x => [x.reason, x.serials])),
    { RETIRED: "2", ACTIVATED: "3-4", REPLACED: "5", NO_SKU: "6-7", SKU_DISABLED: "8" });
  assert.equal(ev.lotWithoutSku, 2);
  await assert.rejects(build(snap, { selection: { selection: { scope: "serials", serials: [1, 41] } } }), (e: { issues?: { message: string }[] }) => /no existen/.test(JSON.stringify(e.issues)));
  await assert.rejects(build(snap, { selection: { selection: { scope: "serials", serials: [2, 3, 6] } } }), (e: { issues?: { message: string }[] }) => /No hay unidades elegibles/.test(JSON.stringify(e.issues)));
  const all = await build(snap);
  assert.equal(all.order.totalUnits, 40 - 7, "retiradas, activadas, reemplazadas, sin SKU y con SKU deshabilitado nunca entran");
});

test("orden congelada: huella reproducible e independiente del manifiesto; reutilización byte a byte", async () => {
  const m = await manifest(100, 11);
  const a = await build(snapshotFrom(m)), b = await build(snapshotFrom(m));
  assert.equal(a.order.sha256, b.order.sha256, "mismos datos → misma huella");
  assert.notEqual(a.order.sha256, m.sha256);
  assert.equal(a.order.batch.manifestSha256, m.sha256);
  const { sha256: ownSha, ...rest } = a.order;
  assert.equal(ownSha, await sha256Hex(canonicalOrderText(rest)));
  const text = serializeOrder(a.order);
  const parsed = await parseOrder(text, { approvedSha256: a.order.sha256 });
  assert.ok(parsed.ok);
  assert.equal(serializeOrder(parsed.order), text, "JSON reutilizado idéntico");
  const p1 = await renderOrderPdf(a.order), p2 = await renderOrderPdf(parsed.order);
  assert.equal(createHash("sha256").update(p1.bytes).digest("hex"), createHash("sha256").update(p2.bytes).digest("hex"), "PDF reproducido idéntico");
  assert.equal(buildProductionCsv(parsed.order), buildProductionCsv(a.order));
  // Otra fecha o revisión → otra orden (otra huella); la numeración no cambia.
  const c = await build(snapshotFrom(m), { revision: 2 });
  assert.notEqual(c.order.sha256, a.order.sha256);
  assert.deepEqual(c.order.units.map(u => [u.serial, u.publicCode]), a.order.units.map(u => [u.serial, u.publicCode]));
});

test("órdenes alteradas: rechazadas aunque se recalcule la huella interna, salvo contra la aprobada", async () => {
  const m = await manifest(30, 13);
  const { order } = await build(snapshotFrom(m));
  const text = serializeOrder(order);
  const j = () => JSON.parse(text);
  const cases: [string, (o: ReturnType<typeof j>) => void, RegExp][] = [
    ["SKU de una unidad", o => { o.units[0].sku = o.skus[1].sku; }, /SKU|declara|agrupar|números/],
    ["tamaño de QR", o => { o.skus[0].qrMm = 12; }, /alterada/],
    ["número de fabricación", o => { o.units[0].serial = 29; }, /etiqueta|duplicado|agrupar/],
    ["código público", o => { o.units[0].publicCode = o.units[1].publicCode; }, /duplicado|URL/],
    ["URL de otro dominio", o => { o.units[0].qrUrl = o.units[0].qrUrl.replace("www.smartnfc.cl", "evil.example"); }, /URL/],
    ["unidad añadida", o => { o.units.push({ ...o.units[0] }); o.totalUnits++; }, /duplicado/],
    ["unidad quitada", o => { o.units.pop(); o.totalUnits--; }, /declara/],
    ["huella del manifiesto", o => { o.batch.manifestSha256 = "0".repeat(64); }, /alterada/],
    ["fabricante", o => { o.manufacturer = "Otro"; }, /alterada/],
    ["demo → real", o => { o.demo = false; }, /alterada/],
  ];
  for (const [name, mutate, re] of cases) {
    const o = j(); mutate(o);
    const r = await parseOrder(JSON.stringify(o));
    assert.ok(!r.ok, `${name}: debía rechazarse`);
    assert.match(JSON.stringify(r.errors), re, name);
  }
  // Atacante que recalcula la huella interna: la orden es coherente, pero no coincide con la huella aprobada.
  const forged = j(); forged.notes = "Cambiada";
  const { sha256: _x, ...body } = forged; void _x;
  forged.sha256 = await sha256Hex(canonicalOrderText(body));
  assert.ok((await parseOrder(JSON.stringify(forged))).ok);
  const r = await parseOrder(JSON.stringify(forged), { approvedSha256: order.sha256 });
  assert.ok(!r.ok); assert.match(JSON.stringify(r.errors), /aprobada/);
  assert.ok(!(await parseOrder("no es json")).ok);
  assert.ok(!(await parseOrder(text.replace('"format"', '"codigo_privado": 1, "format"'))).ok, "archivo con códigos privados rechazado");
});

test("contraste: cambios de SKU, retiro o activación posteriores a la emisión se detectan; la orden no se actualiza", async () => {
  const m = await manifest(60, 14);
  const snap = snapshotFrom(m);
  const { order } = await build(snap);
  const frozen = serializeOrder(order);
  assert.deepEqual(compareOrderWithSnapshot(order, snap), { errors: [], physical: [], warnings: [] });
  const changed: OrderSnapshot = { ...snap, units: snap.units.map(u => u.serial === 7 ? { ...u, skuId: skuId("PET-PRE-PH") } : u.serial === 8 ? { ...u, sourceStatus: "RETIRED" } : u.serial === 9 ? { ...u, sourceStatus: "ACTIVE" } : u) };
  const cmp = compareOrderWithSnapshot(order, changed);
  const msgs = cmp.errors.map(e => e.message).join("\n");
  assert.match(msgs, /Unidad 7: SKU en la orden PET-STD-GM, actualmente PET-PRE-PH/);
  assert.match(msgs, /Unidad 8: ya no es elegible \(Retirada/);
  assert.match(msgs, /Unidad 9: ya no es elegible \(Activada/);
  // Cambios físicos (dimensiones, material, chip) separados de los descriptivos (nombre, estado de la especificación).
  const specChanged: OrderSnapshot = { ...snap, skus: snap.skus.map(s => s.sku === "PET-STD-PM" ? { ...s, material: "Acero", widthMm: 32, specStatus: "CONFIRMED" }
    : s.sku === "PET-STD-GM" ? { ...s, chipModel: "NTAG216" } : s.sku === "PET-STD-PH" ? { ...s, name: "Nuevo nombre" } : s) };
  const sc = compareOrderWithSnapshot(order, specChanged);
  assert.equal(sc.errors.length, 0);
  assert.equal(sc.physical.length, 2);
  assert.match(sc.physical.map(p => p.message).join("\n"), /PET-STD-PM: cambio FÍSICO.*ancho \(mm\): 30 → 32.*material: pendiente → Acero/);
  assert.match(sc.physical.map(p => p.message).join("\n"), /PET-STD-GM: cambio FÍSICO.*chip: pendiente → NTAG216/);
  assert.deepEqual(sc.warnings.map(w => w.message.split(":")[0]).sort(), ["PET-STD-PH", "PET-STD-PM"]);
  assert.match(sc.warnings.find(w => w.message.startsWith("PET-STD-PM"))!.message, /especificación: REFERENCE → CONFIRMED/);
  assert.match(compareOrderWithSnapshot(order, { ...snap, batch: { ...snap.batch, manifestSha256: "1".repeat(64) } }).errors[0].message, /huella del manifiesto/);
  assert.match(compareOrderWithSnapshot(order, { ...snap, demo: false }).errors.map(e => e.message).join(), /DEMO/);
  assert.equal(serializeOrder(order), frozen, "la orden congelada no se modifica");
  // Sin coincidencia del manifiesto regenerado no se emite.
  await assert.rejects(build({ ...snap, batch: { ...snap.batch, manifestMatches: false } }), /regeneración del manifiesto/);
});

test("CSV público de producción: orden de las planchas, sin datos privados, celdas seguras", async () => {
  const m = await manifest(100, 11);
  const { order } = await build(snapshotFrom(m), { notes: "=HYPERLINK(\"x\")" });
  const csv = buildProductionCsv(order);
  assert.ok(csv.startsWith("\uFEFF# SmartNFC · Orden de fabricación"));
  assert.ok(csv.includes(DEMO_MARK));
  const rows = csv.replace(/^\uFEFF/, "").trim().split("\r\n").filter(l => !l.startsWith("#"));
  assert.equal(rows[0], "orden,lote,numero_fabricacion,etiqueta,sku,modelo,codigo_publico,url_qr,url_nfc");
  assert.equal(rows.length, 101);
  assert.deepEqual(rows.slice(1).map(r => r.split(",")[2]).map(Number), order.units.map(u => u.serial));
  assert.doesNotMatch(csv, /codigo_privado|privad[oa]s? de activaci[oó]n:/i);
  assert.ok(!(await parseOrder(csv)).ok);
});

test("configuración inválida y QR que no caben: no se emite", async () => {
  const m = await manifest(20, 15);
  await assert.rejects(build(snapshotFrom(m), { qrMmBySku: { "PET-STD-PM": 4 } }), (e: { issues?: unknown[] }) => /entre 8 y 120/.test(JSON.stringify(e.issues)));
  await assert.rejects(build(snapshotFrom(m), { print: { ...DEFAULT_PRINT, marginMm: 1 } }), (e: { issues?: unknown[] }) => /margen/.test(JSON.stringify(e.issues)));
  await assert.rejects(build(snapshotFrom(m), { issuedAt: "2026-12-15" }), /Fecha/);
  await assert.rejects(build(snapshotFrom(m), { revision: 0 }), /revisión/);
  const warn = await build(snapshotFrom(m, { sku: () => "PET-STD-GM" }), { qrMmBySku: { "PET-STD-GM": 22 } });
  assert.match(warn.warnings.join(), /supera|mide/, "aviso si el QR con su zona de silencio excede la pieza");
});

test("encaje en pieza redonda: limita la diagonal, no el ancho (regresión E1.5)", async () => {
  const cell = (qr: number) => qr * 41 / 33; // 33 módulos + 4 de silencio por lado
  const round = (d: number) => ({ widthMm: d, heightMm: d });
  // Antes: 20 mm (celda 24,85 mm) no avisaba en ninguna chapita, porque 24,85 < 25.
  for (const d of [25, 27, 30]) assert.match(pieceFitWarning(20, cell(20), round(d))!, /24\.8 mm por lado y 35\.1 mm en diagonal: no cabe/);
  // Máximos geométricos por diámetro: el valor informado cabe y 0,1 mm más no.
  for (const [d, max] of [[25, 14.2], [27, 15.3], [30, 17]] as const) {
    assert.ok(pieceFitWarning(20, cell(20), round(d))!.includes(`Máximo geométrico: ${String(max).replace(".", ",")} mm`), `Ø ${d}`);
    assert.equal(pieceFitWarning(max, cell(max), round(d)), null);
    assert.ok(pieceFitWarning(max + 0.1, cell(max + 0.1), round(d)));
  }
  assert.match(pieceFitWarning(20, cell(20), round(30))!, /sin descontar borde, perforación, textos ni tolerancias/);
  // Pieza rectangular: se compara el lado con la menor dimensión. Sin medidas: no se afirma nada.
  assert.equal(pieceFitWarning(20, cell(20), { widthMm: 40, heightMm: 25 }), null);
  assert.match(pieceFitWarning(20, cell(20), { widthMm: 40, heightMm: 24 })!, /de 40 × 24 mm/);
  assert.equal(pieceFitWarning(20, cell(20), { widthMm: null, heightMm: null }), null);

  // Orden y PDF: con 20 mm por defecto, los ocho modelos avisan; con tamaños que caben, ninguno.
  const snap = snapshotFrom(await manifest(100, 12));
  const isFit = (w: string) => w.includes("no cabe en la pieza");
  const def = await build(snap, { qrMmBySku: {} }); // sin tamaños configurados: 20 mm por defecto
  assert.equal(def.order.skus.length, 8);
  assert.equal(def.warnings.filter(isFit).length, 8);
  const cover = (bytes: Uint8Array) => readPdf(bytes).pages.map(pageText).join("\n");
  assert.equal(cover((await renderOrderPdf(def.order)).bytes).match(/AVISO: El QR de 20 mm/g)?.length, 8);
  const ok = await build(snap, { qrMmBySku: Object.fromEntries(SKUS.map(s => [s.sku, 12])) });
  assert.equal(ok.warnings.filter(isFit).length, 0);
  assert.doesNotMatch(cover((await renderOrderPdf(ok.order)).bytes), /AVISO: El QR/);
});

test("mediciones: 100, 500 y 1.000 unidades con verificación completa por decodificación", async t => {
  for (const n of [100, 500, 1000]) {
    const m = await manifest(n, 20 + n);
    const snap = snapshotFrom(m, { sku: s => demoSku(s) });
    const heap0 = process.memoryUsage().heapUsed;
    const t0 = performance.now();
    const { order } = await build(snap);
    const t1 = performance.now();
    const pdf = await renderOrderPdf(order);
    const t2 = performance.now();
    const json = serializeOrder(order), csv = buildProductionCsv(order);
    const heap = (process.memoryUsage().heapUsed - heap0) / 1048576;
    verifyOrderPdf(pdf.bytes, order);
    const t3 = performance.now();
    t.diagnostic(`[medición] ${n} unidades: orden ${(t1 - t0).toFixed(0)} ms · PDF ${(t2 - t1).toFixed(0)} ms, ${pdf.pages} páginas, ${(pdf.bytes.length / 1024).toFixed(0)} KB · JSON ${(json.length / 1024).toFixed(0)} KB · CSV ${(csv.length / 1024).toFixed(0)} KB · heap +${heap.toFixed(0)} MB · verificación ${(t3 - t2).toFixed(0)} ms`);
    console.log(`[medición] ${n} unidades: orden ${(t1 - t0).toFixed(0)} ms · PDF ${(t2 - t1).toFixed(0)} ms, ${pdf.pages} páginas, ${(pdf.bytes.length / 1024).toFixed(0)} KB · JSON ${(json.length / 1024).toFixed(0)} KB · CSV ${(csv.length / 1024).toFixed(0)} KB · heap +${heap.toFixed(0)} MB`);
  }
});

test("filtros de SKU desconocidos: nunca equivalen a «todos»; mezclas válidas/ inválidas rechazadas", async () => {
  const m = await manifest(100, 11);
  const snap = snapshotFrom(m);
  for (const skus of [["PET-XXX-00"], ["PET-STD-PM", "PET-NOPE"], ["pet-std-pm"], [""]]) {
    const ev = evaluateSelection(snap, { selection: { scope: "all" }, skus });
    assert.equal(ev.inScope, 0, `${skus}: el alcance no se amplía`);
    assert.equal(ev.eligible.length, 0);
    assert.ok(ev.unknownSkus.length > 0);
    await assert.rejects(build(snap, { selection: { selection: { scope: "all" }, skus } }), (e: { issues?: unknown[] }) => /SKU desconocidos/.test(JSON.stringify(e.issues)), String(skus));
  }
  // SKU válido pero sin unidades en la selección: alcance vacío (no «todos»).
  const none = evaluateSelection(snap, { selection: { scope: "serials", serials: [1, 5] }, skus: ["PET-PRE-GH"] });
  assert.equal(none.inScope, 0); assert.deepEqual(none.unknownSkus, []);
  // SKU válidos repetidos: sin efecto.
  assert.equal(evaluateSelection(snap, { selection: { scope: "all" }, skus: ["PET-STD-PM", "PET-STD-PM"] }).eligible.length, 20);
});

test("CSV: los campos editables no se interpretan como fórmulas; identificadores y URL intactos", async () => {
  const m = await manifest(20, 16);
  const hostile = ["=HYPERLINK(\"http://x\",\"y\")", "+1+1", "-2+3", "@SUM(A1)", "  =1+1", "\t=1", "\r=1", "＝1", "Normal, con coma \"y comillas\""];
  for (const name of hostile) {
    assert.equal(safeSheetText(name).startsWith("'") || !/^[\s]*[=+\-@＝]/.test(name), true, name);
    const skus = SKUS.map(x => x.sku === "PET-STD-PM" ? { ...x, name } : x);
    const { order } = await build(snapshotFrom(m, { skus, sku: () => "PET-STD-PM" }));
    const csv = buildProductionCsv(order);
    const rows = csv.replace(/^\uFEFF/, "").trim().split("\r\n").filter(l => !l.startsWith("#"));
    assert.equal(rows.length, 21, `${JSON.stringify(name)}: sin filas partidas por saltos de línea`);
    for (const row of rows.slice(1)) {
      // Modelo: con quote o sin, al quitar comillas RFC 4180 el contenido no empieza con un disparador de fórmula.
      const cells = row.match(/("([^"]|"")*"|[^,]*)(,|$)/g)!.map(c => c.replace(/,$/, ""));
      const model = cells[5].startsWith("\"") ? cells[5].slice(1, -1).replace(/""/g, "\"") : cells[5];
      assert.doesNotMatch(model, /^[\s]*[=+\-@＝\t\r]/, `${JSON.stringify(name)} → ${model}`);
      // Identificadores públicos y URL sin alterar.
      const u = order.units.find(x => String(x.serial) === cells[2])!;
      assert.deepEqual([cells[0], cells[1], cells[3], cells[4], cells[6], cells[7], cells[8]], [order.orderId, order.batch.ref, u.label, u.sku, u.publicCode, u.qrUrl, u.nfcUrl]);
    }
  }
  assert.equal(safeSheetText("Chapita Pet estándar · perro macho"), "Chapita Pet estándar · perro macho");
});

test("parseOrder rechaza órdenes recuperadas inválidas sin lanzar excepciones", async () => {
  const m = await manifest(30, 17);
  const { order } = await build(snapshotFrom(m));
  const base = serializeOrder(order);
  const resign = async (o: Record<string, unknown>) => {
    const { sha256: _s, ...body } = o; void _s;
    return JSON.stringify({ ...o, sha256: await sha256Hex(canonicalOrderText(body as Omit<ManufacturingOrder, "sha256">)) });
  };
  const mutate = (f: (o: any) => void) => { const o = JSON.parse(base); f(o); return o; }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const cases: [string, any, RegExp][] = [ // eslint-disable-line @typescript-eslint/no-explicit-any
    ["revisión 0", mutate(o => { o.revision = 0; }), /Revisión/],
    ["revisión 100", mutate(o => { o.revision = 100; }), /Revisión/],
    ["revisión decimal", mutate(o => { o.revision = 1.5; }), /Revisión/],
    ["fecha imposible", mutate(o => { o.issuedAt = "2026-13-45T25:61:00.000Z"; }), /Fecha/],
    ["fecha 30 de febrero", mutate(o => { o.issuedAt = "2026-02-30T10:00:00.000Z"; }), /Fecha/],
    ["fecha no texto", mutate(o => { o.issuedAt = 12345; }), /Fecha/],
    ["formato de página", mutate(o => { o.print.format = "A0"; }), /Formato/],
    ["margen", mutate(o => { o.print.marginMm = 0; }), /margen/],
    ["zona de silencio", mutate(o => { o.print.quietModules = 2; }), /silencio/],
    ["página personalizada sin medidas", mutate(o => { o.print.format = "CUSTOM"; }), /personalizada/],
    ["QR que no cabe", mutate(o => { o.print.format = "CUSTOM"; o.print.customWidthMm = 50; o.print.customHeightMm = 50; o.skus.forEach((x: { qrMm: number }) => { x.qrMm = 60; }); }), /no cabe/],
    ["cantidad inconsistente", mutate(o => { o.skus[0].quantity += 1; }), /declara/],
    ["identidad duplicada", mutate(o => { o.units[1].publicCode = o.units[0].publicCode; o.units[1].qrUrl = o.units[0].qrUrl; o.units[1].nfcUrl = o.units[0].nfcUrl; }), /duplicado/],
    ["identificador de otra orden", mutate(o => { o.orderId = o.orderId.replace("-R1", "-R2"); }), /identificador/],
  ];
  for (const [name, o, re] of cases) {
    let r: Awaited<ReturnType<typeof parseOrder>> | undefined;
    await assert.doesNotReject(async () => { r = await parseOrder(await resign(o)); }, name);
    assert.ok(r && !r.ok, `${name}: debía rechazarse`);
    assert.match(JSON.stringify(!r!.ok && r!.errors), re, name);
  }
  // Otro lote.
  const other = await parseOrder(base, { expectedRef: "PET-COM-20991231-ZZZZZZ" });
  assert.ok(!other.ok); assert.match(JSON.stringify(!other.ok && other.errors), /pertenece al lote/);
  assert.ok((await parseOrder(base, { expectedRef: order.batch.ref, approvedSha256: order.sha256 })).ok);
  // Huella interna recalculada tras un cambio: íntegra en sí, rechazada contra la aprobada.
  const forged = await resign(mutate(o => { o.units.pop(); o.totalUnits--; o.skus[o.skus.length - 1].quantity--; }));
  const f = await parseOrder(forged, { approvedSha256: order.sha256 });
  assert.ok(!f.ok);
  for (const bad of ["", "{", "null", "[]", "{\"format\":1}", "x".repeat(10)]) await assert.doesNotReject(parseOrder(bad));
});
