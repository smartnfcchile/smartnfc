import "./helpers/test-database";
// SmartNFC Core · P2a — plancha PDF de QR vectoriales. Solo datos ficticios; sin base de datos ni red.
// Verificación geométrica: se lee el PDF generado (flujos descomprimidos), se reconstruye cada QR a partir de sus
// rectángulos y se compara módulo a módulo con la matriz de la URL del manifiesto. Además: zona de silencio libre,
// medidas en mm, ausencia de imágenes, rangos, determinismo y mediciones de 100, 500 y 1.000 unidades.
import { fakePublicCsv } from "./helpers/production-fixtures";
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createManifest, parsePetPublicCsv, serializeManifest, type Manifest } from "../../lib/production/pet-manifest";
import { DEFAULT_OPTIONS, computeLayout, mmToPt, renderSheetPdf, type SheetOptions } from "../../lib/production/qr-sheet";
import { qrModules } from "../../lib/qr/svg";

async function manifest(count: number, seed: number): Promise<Manifest> {
  const parsed = parsePetPublicCsv((await fakePublicCsv(count, seed)).csv);
  if (!parsed.ok) throw new Error(parsed.errors[0].message);
  return createManifest(parsed.value);
}

type Rect = { x: number; y: number; w: number; h: number };
type Group = { k: number; rects: Rect[] };
type PageContent = { mediaBox: number[]; groups: Group[]; texts: { x: number; y: number; s: string }[]; raw: string };

/** Lector mínimo del PDF generado (sin dependencias): objetos, MediaBox y flujos de contenido Flate. */
function readPdf(bytes: Uint8Array): { pages: PageContent[]; rawAll: string } {
  const buf = Buffer.from(bytes);
  const latin = buf.toString("latin1");
  const objects = new Map<number, { dict: string; stream?: Buffer }>();
  const re = /(\d+) 0 obj\s*([\s\S]*?)endobj/g;
  for (let m; (m = re.exec(latin));) {
    const body = m[2], si = body.indexOf("stream");
    if (si < 0) { objects.set(+m[1], { dict: body }); continue; }
    const dict = body.slice(0, si);
    const start = m.index + m[0].indexOf("stream") + "stream".length + (latin[m.index + m[0].indexOf("stream") + 6] === "\r" ? 2 : 1);
    const len = Number(/\/Length (\d+)/.exec(dict)![1]);
    const data = buf.subarray(start, start + len);
    objects.set(+m[1], { dict, stream: /FlateDecode/.test(dict) ? inflateSync(data) : data });
  }
  const pages: PageContent[] = [];
  let rawAll = "";
  for (const [, o] of [...objects].sort((a, b) => a[0] - b[0])) {
    if (!/\/Type \/Page\b/.test(o.dict)) continue;
    const mediaBox = /\/MediaBox \[([^\]]+)\]/.exec(o.dict)![1].trim().split(/\s+/).map(Number);
    const refs = [...(/\/Contents (\[[^\]]*\]|\d+ 0 R)/.exec(o.dict)![1].matchAll(/(\d+) 0 R/g))].map(r => +r[1]);
    const raw = refs.map(r => objects.get(r)!.stream!.toString("latin1")).join("\n");
    rawAll += raw;
    const groups: Group[] = [], texts: PageContent["texts"] = [];
    let k = -1, cur: Rect[] = [];
    for (const line of raw.split("\n")) {
      const t = line.trim().split(/\s+/);
      const op = t[t.length - 1];
      if (op === "k") k = Number(t[3]);
      else if (op === "re") cur.push({ x: +t[0], y: +t[1], w: +t[2], h: +t[3] });
      else if (op === "f") { groups.push({ k, rects: cur }); cur = []; }
      else if (op === "Tm") texts.push({ x: +t[4], y: +t[5], s: "" });
      else if (op === "Tj" && texts.length) texts[texts.length - 1].s = line.trim();
    }
    pages.push({ mediaBox, groups, texts, raw });
  }
  return { pages, rawAll: latin + rawAll };
}

/** Reconstruye la matriz de módulos desde los rectángulos negros de un QR. */
function rebuild(rects: Rect[]) {
  const x0 = Math.min(...rects.map(r => r.x)), x1 = Math.max(...rects.map(r => r.x + r.w));
  const y0 = Math.min(...rects.map(r => r.y)), y1 = Math.max(...rects.map(r => r.y + r.h));
  const mod = Math.min(...rects.map(r => r.h));
  const size = Math.round((x1 - x0) / mod);
  const grid = new Uint8Array(size * size);
  for (const r of rects) {
    const row = Math.round((y1 - (r.y + r.h)) / mod), c0 = Math.round((r.x - x0) / mod), n = Math.round(r.w / mod);
    for (let c = c0; c < c0 + n; c++) grid[row * size + c] = 1;
  }
  return { size, grid, bbox: { x0, x1, y0, y1 }, mod };
}

/** Verifica que cada QR de la plancha codifica la URL QR de su unidad (por orden) y que su zona de silencio está libre. */
function verifySheet(pdfBytes: Uint8Array, m: Manifest, o: SheetOptions) {
  const layout = computeLayout(m, o);
  assert.ok(layout.ok);
  const { pages } = readPdf(pdfBytes);
  assert.equal(pages.length, layout.layout.pages);
  const units = layout.layout.units;
  let idx = 0;
  for (const page of pages) {
    const white = page.groups.filter(g => g.k === 0), black = page.groups.filter(g => g.k === 1);
    assert.equal(white.length, black.length);
    for (let i = 0; i < black.length; i++, idx++) {
      const unit = units[idx];
      const expected = qrModules(unit.qrUrl);
      const got = rebuild(black[i].rects);
      assert.equal(got.size, expected.size, `${unit.label}: tamaño de símbolo`);
      assert.deepEqual([...got.grid], [...expected.data], `${unit.label}: los módulos no coinciden con la URL del manifiesto`);
      // Tamaño físico del símbolo.
      assert.ok(Math.abs((got.bbox.x1 - got.bbox.x0) - mmToPt(o.qrMm)) < 0.01, `${unit.label}: ancho del QR`);
      // Zona de silencio: el rectángulo blanco excede el símbolo exactamente quietModules módulos por lado…
      const [q] = white[i].rects, quiet = o.quietModules * got.mod;
      for (const [a, b] of [[q.x, got.bbox.x0 - quiet], [q.x + q.w, got.bbox.x1 + quiet], [q.y, got.bbox.y0 - quiet], [q.y + q.h, got.bbox.y1 + quiet]]) assert.ok(Math.abs(a - b) < 0.01, `${unit.label}: zona de silencio`);
      // …y ningún otro rectángulo negro ni texto cae dentro de ella.
      for (let j = 0; j < black.length; j++) if (j !== i) for (const r of black[j].rects) {
        assert.ok(r.x >= q.x + q.w || r.x + r.w <= q.x || r.y >= q.y + q.h || r.y + r.h <= q.y, `${unit.label}: QR vecino invade la zona de silencio`);
      }
      for (const t of page.texts) assert.ok(!(t.x > q.x && t.x < q.x + q.w && t.y > q.y && t.y < q.y + q.h), `${unit.label}: texto dentro de la zona de silencio`);
      // Número de fabricación bajo el QR.
      const serial = unit.label.slice(unit.label.lastIndexOf("-") + 1);
      assert.ok(page.texts.some(t => t.s.startsWith(`<${Buffer.from(serial, "latin1").toString("hex").toUpperCase()}>`)), `${unit.label}: número visible`);
    }
  }
  assert.equal(idx, units.length);
  return pages;
}

const hex = (s: string) => `<${Buffer.from(s, "latin1").toString("hex").toUpperCase()}>`;
const SAMPLE_DIR = process.env.P2A_SAMPLE_DIR;

test("5 unidades A4: QR vectoriales correctos, página A4 exacta, sin imágenes y sin códigos privados", async () => {
  const m = await manifest(5, 31);
  const r = await renderSheetPdf(m, DEFAULT_OPTIONS);
  const pages = verifySheet(r.bytes, m, DEFAULT_OPTIONS);
  assert.deepEqual(pages[0].mediaBox.map(n => Math.round(n * 100) / 100), [0, 0, 595.28, 841.89]);
  const { rawAll } = readPdf(r.bytes);
  assert.doesNotMatch(rawAll, /\/Subtype\s*\/Image|\/DCTDecode|\/JPXDecode|\/CCITTFax|\bDo\b|\bBI\b/);
  assert.ok([...rawAll.matchAll(/\/XObject <<([^>]*)>>/g)].every(m => m[1].trim() === ""), "sin XObject");
  assert.doesNotMatch(rawAll, /privad|activaci/i);
  assert.ok(r.filename.startsWith("PET-COM-20991231-DEMO01-QR-0001-0005-A4-20mm"));
});

test("100 unidades A4 y A3 con distintos tamaños: correspondencia exacta QR ↔ manifiesto", async () => {
  const m = await manifest(100, 32);
  for (const o of [DEFAULT_OPTIONS, { ...DEFAULT_OPTIONS, format: "A3" as const, qrMm: 15, gapMm: 2 }, { ...DEFAULT_OPTIONS, orientation: "landscape" as const, qrMm: 25, quietModules: 6 }]) {
    verifySheet((await renderSheetPdf(m, o)).bytes, m, o);
  }
});

test("páginas densas (A3, QR 12 mm, más de 300 por página) no desbordan la pila y siguen siendo exactas", async () => {
  const m = await manifest(500, 37);
  const o: SheetOptions = { ...DEFAULT_OPTIONS, format: "A3", qrMm: 12, gapMm: 1, labelPt: 6 };
  const layout = computeLayout(m, o);
  assert.ok(layout.ok && layout.layout.perPage > 300, "página densa");
  verifySheet((await renderSheetPdf(m, o)).bytes, m, o);
});

test("página personalizada en mm y medidas físicas", async () => {
  const m = await manifest(20, 33);
  const o: SheetOptions = { ...DEFAULT_OPTIONS, format: "CUSTOM", customWidthMm: 320, customHeightMm: 450, qrMm: 18.5 };
  const pages = verifySheet((await renderSheetPdf(m, o)).bytes, m, o);
  assert.ok(Math.abs(pages[0].mediaBox[2] - mmToPt(320)) < 0.01 && Math.abs(pages[0].mediaBox[3] - mmToPt(450)) < 0.01);
});

test("exportación por rangos conserva los números permanentes", async () => {
  const m = await manifest(100, 34);
  const o = { ...DEFAULT_OPTIONS, fromSerial: 41, toSerial: 60 };
  const r = await renderSheetPdf(m, o);
  verifySheet(r.bytes, m, o);
  assert.ok(r.filename.includes("-QR-0041-0060-"));
  const { pages } = readPdf(r.bytes);
  assert.ok(pages[0].texts.some(t => t.s.includes(hex("0041"))));
  assert.ok(!pages.some(p => p.texts.some(t => t.s.includes(hex("0040")) || t.s.includes(hex("0061")))));
});

test("exportaciones repetidas producen el mismo PDF byte a byte", async () => {
  const m = await manifest(100, 35);
  const a = await renderSheetPdf(m, DEFAULT_OPTIONS), b = await renderSheetPdf(m, DEFAULT_OPTIONS);
  assert.equal(createHash("sha256").update(a.bytes).digest("hex"), createHash("sha256").update(b.bytes).digest("hex"));
});

test("parámetros inválidos y rangos fuera del lote se rechazan antes de generar", async () => {
  const m = await manifest(10, 36);
  const bad: Partial<SheetOptions>[] = [{ qrMm: 5 }, { quietModules: 3 }, { marginMm: 2 }, { fromSerial: 0 }, { toSerial: 11 }, { fromSerial: 6, toSerial: 5 },
    { format: "CUSTOM", customWidthMm: 10, customHeightMm: 10 }, { qrMm: 100, marginMm: 50 }];
  for (const p of bad) {
    const r = computeLayout(m, { ...DEFAULT_OPTIONS, ...p });
    assert.equal(r.ok, false, JSON.stringify(p));
    await assert.rejects(renderSheetPdf(m, { ...DEFAULT_OPTIONS, ...p }));
  }
  const small = computeLayout(m, { ...DEFAULT_OPTIONS, qrMm: 10 });
  assert.ok(small.ok && small.warnings.some(w => w.includes("Módulo")));
});

test("mediciones de 100, 500 y 1.000 unidades (tiempo, memoria y tamaño) con verificación completa", async t => {
  const rows: string[] = [];
  for (const count of [100, 500, 1000]) {
    const m = await manifest(count, 40 + count);
    global.gc?.();
    const heap0 = process.memoryUsage().heapUsed, t0 = performance.now();
    const r = await renderSheetPdf(m, DEFAULT_OPTIONS);
    const ms = performance.now() - t0, heap = (process.memoryUsage().heapUsed - heap0) / 1048576;
    verifySheet(r.bytes, m, DEFAULT_OPTIONS);
    const line = `${count} unidades · ${r.pages} páginas A4 (QR 20 mm) · PDF ${(r.bytes.length / 1024).toFixed(0)} KB · ${ms.toFixed(0)} ms · Δheap ${heap.toFixed(1)} MB · manifiesto ${(serializeManifest(m).length / 1024).toFixed(0)} KB`;
    rows.push(line); t.diagnostic(line);
    assert.ok(r.bytes.length < 4.5 * 1024 * 1024, "bajo el límite de respuesta de Vercel aunque se genera en el navegador");
    if (SAMPLE_DIR && count === 100) {
      mkdirSync(SAMPLE_DIR, { recursive: true });
      writeFileSync(join(SAMPLE_DIR, r.filename), r.bytes);
      writeFileSync(join(SAMPLE_DIR, `${m.batch.ref}-manifiesto.json`), serializeManifest(m));
      writeFileSync(join(SAMPLE_DIR, `${m.batch.ref}-codigos-publicos-FICTICIO.csv`), (await fakePublicCsv(count, 40 + count)).csv);
    }
    if (SAMPLE_DIR) writeFileSync(join(SAMPLE_DIR, `mediciones.txt`), rows.join("\n") + "\n");
  }
});
