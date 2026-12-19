import "./helpers/test-database";
// SmartNFC Core · E1.5 — hoja de calibración de QR de 10 a 15 mm. Los QR del PDF se decodifican con el decodificador independiente.
import test from "node:test";
import assert from "node:assert/strict";
import { decodeQr, pageText, readPdf, rebuild } from "./helpers/pdf-qr";
import { qrModules } from "../../lib/qr/svg";
import { petQrUrl } from "../../lib/production/pet-manifest";
import { mmToPt } from "../../lib/production/qr-sheet";
import { pieceFitWarning } from "../../lib/production/manufacturing-order";
import { CALIBRATION_COPIES, CALIBRATION_SIZES_MM, PIECE_DIAMETERS_MM, calibrationLabel, calibrationUrl, renderCalibrationPdf, roundPieceFit } from "../../lib/production/qr-calibration";

const near = (a: number, b: number, msg: string) => assert.ok(Math.abs(a - b) < 0.02, `${msg}: ${a} ≠ ${b}`);
const total = (qrMm: number) => qrMm * 41 / 33;

test("URL ficticias: misma densidad que las reales, sin dominio de producción ni repeticiones", async () => {
  const urls: string[] = [];
  for (const s of CALIBRATION_SIZES_MM) for (let n = 1; n <= CALIBRATION_COPIES; n++) urls.push(await calibrationUrl(s, n));
  assert.equal(new Set(urls).size, urls.length);
  const real = petQrUrl(urls[0].split("/pet/")[1].slice(0, 27));
  for (const u of urls) {
    assert.match(u, /^https:\/\/pruebas\.invalid\/pet\/[A-HJKMNP-TW-Z2-9]{27}\?s=qr$/);
    assert.equal(u.length, real.length);
    assert.equal(qrModules(u).size, qrModules(real).size);
  }
});

test("PDF: cada QR mide lo indicado SIN zona de silencio y reserva el total CON ella; se decodifica; determinista", async () => {
  const bytes = await renderCalibrationPdf();
  assert.deepEqual(Buffer.from(await renderCalibrationPdf()), Buffer.from(bytes));
  const { pages, images } = readPdf(bytes);
  assert.equal(pages.length, 2); assert.equal(images, 0);
  const expected = [
    CALIBRATION_SIZES_MM.flatMap(s => Array.from({ length: CALIBRATION_COPIES }, (_, i) => ({ s, n: i + 1 }))),
    PIECE_DIAMETERS_MM.flatMap(() => CALIBRATION_SIZES_MM.map(s => ({ s, n: 1 }))),
  ];
  for (const [p, page] of pages.entries()) {
    near(page.mediaBox[2], mmToPt(210), "ancho A4"); near(page.mediaBox[3], mmToPt(297), "alto A4");
    const quiet = page.groups.filter(g => g.k === 0), symbols = page.groups.filter(g => g.k === 1 && g.rects.length > 100);
    assert.equal(quiet.length, expected[p].length); assert.equal(symbols.length, expected[p].length);
    for (const [i, { s, n }] of expected[p].entries()) {
      const { size, grid, bbox } = rebuild(symbols[i].rects), cell = quiet[i].rects[0], name = `p${p + 1} ${calibrationLabel(s, n)}`;
      near(bbox.x1 - bbox.x0, mmToPt(s), `${name} símbolo`); near(bbox.y1 - bbox.y0, mmToPt(s), `${name} símbolo`);
      near(cell.w, mmToPt(total(s)), `${name} total`); near(cell.h, mmToPt(total(s)), `${name} total`);
      const q = mmToPt(s / 33 * 4);
      near(bbox.x0 - cell.x, q, `${name} silencio izq.`); near(cell.x + cell.w - bbox.x1, q, `${name} silencio der.`);
      near(bbox.y0 - cell.y, q, `${name} silencio inf.`); near(cell.y + cell.h - bbox.y1, q, `${name} silencio sup.`);
      assert.equal(decodeQr(size, grid).text, await calibrationUrl(s, n));
    }
  }
});

test("PDF: los textos distinguen tamaño del QR, zona de silencio y total, y declaran los límites del cálculo", async () => {
  const { pages } = readPdf(await renderCalibrationPdf());
  const [p1, p2] = pages.map(pageText);
  for (const s of CALIBRATION_SIZES_MM) {
    assert.ok(p1.includes(`QR ${s} mm · módulo ${(s / 33).toFixed(3)} mm · zona de silencio ${(s / 33 * 4).toFixed(2)} mm por lado · total ${total(s).toFixed(2)} mm`));
    assert.equal(p2.split("\n").filter(l => l === `QR ${s} mm`).length, 3);
    assert.equal(p2.split("\n").filter(l => l === `total ${total(s).toFixed(2)} mm`).length, 3);
  }
  assert.match(p1, /tamaño indicado es el del símbolo, sin la zona de silencio/);
  assert.match(p2, /NO contempla la perforación ni las tolerancias definitivas \(requieren muestras físicas\)/);
  for (const p of [p1, p2]) { assert.match(p, /NO COMERCIALIZAR/); assert.doesNotMatch(p, /smartnfc\.cl/); }
});

test("encaje: clasifica por la diagonal del total y coincide con el aviso de la orden de fabricación", () => {
  const row = (d: number) => CALIBRATION_SIZES_MM.map(s => roundPieceFit(total(s), d));
  const B = "CON_BORDE", S = "SIN_BORDE", N = "NO_CABE";
  assert.deepEqual(row(25), [B, B, B, S, S, N]);
  assert.deepEqual(row(27), [B, B, B, B, S, S]);
  assert.deepEqual(row(30), [B, B, B, B, B, B]);
  for (const d of PIECE_DIAMETERS_MM) for (const s of CALIBRATION_SIZES_MM)
    assert.equal(roundPieceFit(total(s), d) === N, pieceFitWarning(s, total(s), { widthMm: d, heightMm: d }) !== null, `${s} mm en Ø ${d}`);
});
