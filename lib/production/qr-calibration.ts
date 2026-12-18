// SmartNFC Core · E1.5 — hoja de calibración de QR (10 a 15 mm) para validar muestras físicas con cualquier fabricante.
// Módulo puro y determinista. Los QR tienen el mismo largo de URL, versión (4-M, 33 × 33 módulos) y trazado que los reales,
// pero apuntan al dominio reservado `.invalid` (RFC 2606): leerlos nunca consulta producción ni coincide con una chapita.
import { PET_CODE_ALPHABET, PET_PUBLIC_CODE_LENGTH, sha256Hex } from "./pet-manifest";
import { DEFAULT_OPTIONS, PAGE_SIZES, createSheetContext, drawScaleBar, drawTextMm, mmToPt, qrSymbolOps } from "./qr-sheet";
import { qrModules } from "../qr/svg";

export const CALIBRATION_SIZES_MM = [10, 11, 12, 13, 14, 15] as const;
export const CALIBRATION_COPIES = 5;
export const PIECE_DIAMETERS_MM = [25, 27, 30] as const;
/** Borde SUPUESTO en la página de encaje (borde impreso + tolerancia de corte). No es una especificación validada. */
export const ASSUMED_EDGE_MM = 1.5;
/** Mismo largo que el dominio comercial, para conservar la densidad del QR. */
export const CALIBRATION_ORIGIN = "https://pruebas.invalid";
const QUIET_MODULES = 4;
const MARGIN = 10;

export const calibrationLabel = (sizeMm: number, n: number) => `C-${sizeMm}-${n}`;
/** URL ficticia reproducible de cada muestra. */
export async function calibrationUrl(sizeMm: number, n: number) {
  const hex = await sha256Hex(`smartnfc.qr-calibration.v1|${calibrationLabel(sizeMm, n)}`);
  let code = "";
  for (let i = 0; i < PET_PUBLIC_CODE_LENGTH; i++) code += PET_CODE_ALPHABET[parseInt(hex.slice(i * 2, i * 2 + 2), 16) % PET_CODE_ALPHABET.length];
  return `${CALIBRATION_ORIGIN}/pet/${code}?s=qr`;
}

export type PieceFit = "CON_BORDE" | "SIN_BORDE" | "NO_CABE";
const FIT_TEXT: Record<PieceFit, string> = { CON_BORDE: "cabe con borde", SIN_BORDE: "invade el borde", NO_CABE: "NO CABE" };
/** Encaje geométrico de un QR centrado (con zona de silencio) en una pieza redonda, sin considerar la perforación. */
export function roundPieceFit(cellMm: number, diameterMm: number): PieceFit {
  const diagonal = cellMm * Math.SQRT2;
  return diagonal <= diameterMm - 2 * ASSUMED_EDGE_MM ? "CON_BORDE" : diagonal <= diameterMm ? "SIN_BORDE" : "NO_CABE";
}

export async function renderCalibrationPdf(): Promise<Uint8Array> {
  const ctx = await createSheetContext({ title: "SmartNFC Pet · Calibración de QR 10-15 mm", subject: "Muestra técnica con códigos ficticios", creator: "SmartNFC Core E1.5" });
  const { lib, pdf } = ctx;
  const { widthMm: W, heightMm: H } = PAGE_SIZES.A4, hPt = mmToPt(H);
  const black = lib.cmyk(0, 0, 0, 1), grey = lib.cmyk(0, 0, 0, 0.5);
  const modules = qrModules(await calibrationUrl(CALIBRATION_SIZES_MM[0], 1)).size;
  const geometry = (qrMm: number) => { const mod = qrMm / modules; return { mod, quiet: mod * QUIET_MODULES, cell: qrMm + 2 * mod * QUIET_MODULES }; };
  type Page = ReturnType<typeof pdf.addPage>;
  const newPage = () => pdf.addPage([mmToPt(W), hPt]);
  const text = (p: Page, s: string, x: number, y: number, size: number, bold = false) => drawTextMm(ctx, p, s, x, y, size, bold, H);
  const centered = (p: Page, s: string, cx: number, y: number, size: number, bold = false) =>
    text(p, s, cx - (bold ? ctx.bold : ctx.regular).widthOfTextAtSize(s, size) * 25.4 / 72 / 2, y, size, bold);
  const footer = (p: Page) => drawScaleBar(ctx, p, { ...DEFAULT_OPTIONS, marginMm: MARGIN }, H, "Esta barra debe medir 50 mm impresa; si no, la prueba no es válida. Códigos ficticios: sin datos privados.");

  // Página 1: lectura. Cinco muestras distintas por tamaño y casillas para anotar.
  let page = newPage();
  text(page, "MUESTRA TÉCNICA — NO COMERCIALIZAR", MARGIN, 10, 15, true);
  text(page, "SmartNFC Pet · Calibración de QR de 10 a 15 mm · Página 1 de 2: lectura", MARGIN, 17.5, 9, true);
  [
    "Imprimir al 100 %, sin «ajustar a la página», en el mismo material, proceso y acabado de la chapita (estándar: impresión 3D; premium: acrílico).",
    `El tamaño indicado es el del símbolo, sin la zona de silencio de ${QUIET_MODULES} módulos. QR de ${modules} × ${modules} módulos, corrección M, igual que los reales.`,
    "Al leerlos debe aparecer una dirección «pruebas.invalid» que NO abre ninguna página: basta con que el teléfono la reconozca.",
    "Anota cuántas de las 5 muestras lee cada teléfono, a unos 10-15 cm, con luz interior y al sol.",
  ].forEach((s, i) => text(page, s, MARGIN, 23 + i * 3.8, 7));
  let y = 41;
  for (const size of CALIBRATION_SIZES_MM) {
    const g = geometry(size);
    text(page, `QR ${size} mm · módulo ${g.mod.toFixed(3)} mm · zona de silencio ${g.quiet.toFixed(2)} mm por lado · total ${g.cell.toFixed(2)} mm`, MARGIN, y, 8, true);
    y += 4.5;
    for (let n = 1; n <= CALIBRATION_COPIES; n++) {
      const x = MARGIN + (n - 1) * 23;
      page.pushOperators(...qrSymbolOps(lib, await calibrationUrl(size, n), x, y, size, g.quiet, g.cell, hPt));
      centered(page, calibrationLabel(size, n), x + g.cell / 2, y + g.cell + 0.8, 6.5, true);
    }
    ["Android interior ___/5    sol ___/5", "iPhone   interior ___/5    sol ___/5", "Medida impresa: ______ mm"].forEach((s, i) => text(page, s, 138, y + 1.5 + i * 5, 8));
    y += g.cell + 10;
  }
  footer(page);

  // Página 2: encaje a tamaño real sobre siluetas de 25, 27 y 30 mm.
  page = newPage();
  text(page, "MUESTRA TÉCNICA — NO COMERCIALIZAR", MARGIN, 10, 15, true);
  text(page, "SmartNFC Pet · Calibración de QR de 10 a 15 mm · Página 2 de 2: encaje en la chapita", MARGIN, 17.5, 9, true);
  [
    "Siluetas a tamaño real. Línea continua: diámetro de referencia, pendiente de medir en la muestra física.",
    `Línea punteada: borde SUPUESTO de ${String(ASSUMED_EDGE_MM).replace(".", ",")} mm. El cuadro gris es el QR con su zona de silencio, que debe quedar libre.`,
    "Encaje solo geométrico: NO contempla la perforación ni las tolerancias definitivas (requieren muestras físicas), ni los textos o el número.",
  ].forEach((s, i) => text(page, s, MARGIN, 23 + i * 3.8, 7));
  const pitch = (W - 2 * MARGIN) / CALIBRATION_SIZES_MM.length;
  y = 42;
  for (const d of PIECE_DIAMETERS_MM) {
    text(page, `Chapita Ø ${d} mm`, MARGIN, y, 9, true);
    y += 6;
    for (const [i, size] of CALIBRATION_SIZES_MM.entries()) {
      const g = geometry(size), cx = MARGIN + pitch * (i + 0.5), cy = y + d / 2, fit = roundPieceFit(g.cell, d);
      page.pushOperators(...qrSymbolOps(lib, await calibrationUrl(size, 1), cx - g.cell / 2, cy - g.cell / 2, size, g.quiet, g.cell, hPt));
      page.drawRectangle({ x: mmToPt(cx - g.cell / 2), y: hPt - mmToPt(cy + g.cell / 2), width: mmToPt(g.cell), height: mmToPt(g.cell), borderColor: grey, borderWidth: 0.25 });
      page.drawCircle({ x: mmToPt(cx), y: hPt - mmToPt(cy), size: mmToPt(d / 2), borderColor: black, borderWidth: 0.5 });
      page.drawCircle({ x: mmToPt(cx), y: hPt - mmToPt(cy), size: mmToPt(d / 2 - ASSUMED_EDGE_MM), borderColor: grey, borderWidth: 0.4, borderDashArray: [2, 1.5] });
      centered(page, `QR ${size} mm`, cx, y + d + 1.5, 7.5, true);
      centered(page, `total ${g.cell.toFixed(2)} mm`, cx, y + d + 5, 7);
      centered(page, FIT_TEXT[fit], cx, y + d + 8.3, 7, fit === "NO_CABE");
    }
    y += d + 21;
  }
  footer(page);
  return pdf.save({ useObjectStreams: false });
}
