// SmartNFC Core · P2a. Plancha de producción con QR vectoriales a partir de un manifiesto aprobado.
//
// Módulo puro (navegador y Node). Cada QR se dibuja como UN trazado compuesto de rectángulos (operadores PDF `re` + `f`)
// en negro 100 % K sobre su zona de silencio blanca: no hay imágenes PNG/JPG. Medidas físicas en milímetros, con
// el PDF a escala 1:1 (1 mm = 72/25,4 pt). La salida es determinista: mismos manifiesto y parámetros → mismos bytes.
// El PDF solo contiene datos públicos del manifiesto: nunca códigos privados ni datos personales.
import type { PDFFont } from "pdf-lib";
import { qrModules } from "../qr/svg";
import type { Manifest, ManifestUnit } from "./pet-manifest";

export const PAGE_SIZES = { A4: { widthMm: 210, heightMm: 297 }, A3: { widthMm: 297, heightMm: 420 } } as const;
export type PageFormat = keyof typeof PAGE_SIZES | "CUSTOM";

export type SheetOptions = {
  format: PageFormat;
  orientation: "portrait" | "landscape";
  /** Solo con format CUSTOM. */
  customWidthMm?: number;
  customHeightMm?: number;
  /** Lado del símbolo QR, SIN la zona de silencio. */
  qrMm: number;
  /** Zona de silencio en módulos (mínimo 4, norma ISO/IEC 18004). */
  quietModules: number;
  /** Separación entre zonas de silencio de celdas vecinas. */
  gapMm: number;
  marginMm: number;
  /** Tamaño del número de fabricación bajo cada QR. */
  labelPt: number;
  /** Rango de fabricación a exportar (incluido). Por defecto, el lote completo. */
  fromSerial?: number;
  toSerial?: number;
};

export const DEFAULT_OPTIONS: SheetOptions = { format: "A4", orientation: "portrait", qrMm: 20, quietModules: 4, gapMm: 3, marginMm: 10, labelPt: 7 };

export const LIMITS = { minQrMm: 8, maxQrMm: 120, minMarginMm: 5, maxGapMm: 50, minLabelPt: 5, maxLabelPt: 14, minPageMm: 50, maxPageMm: 1200 };
/** Bajo este tamaño de módulo la lectura con cámaras de teléfono puede empeorar (aviso, no bloqueo). */
export const MODULE_WARNING_MM = 0.35;

const HEADER_MM = 13;
const FOOTER_MM = 8;
const LABEL_GAP_MM = 0.8;
const PT_PER_MM = 72 / 25.4;
export const mmToPt = (mm: number) => mm * PT_PER_MM;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

export type Layout = {
  pageWidthMm: number; pageHeightMm: number;
  symbolModules: number; moduleMm: number; quietMm: number;
  cellWidthMm: number; cellHeightMm: number; labelHeightMm: number;
  cols: number; rows: number; perPage: number;
  units: ManifestUnit[]; pages: number;
  fromSerial: number; toSerial: number;
};

export type LayoutResult = { ok: true; layout: Layout; warnings: string[] } | { ok: false; errors: string[] };

const inRange = (v: number | undefined, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;

/** Calcula la distribución sin generar el PDF (lo usa también la vista previa). */
export function computeLayout(m: Manifest, o: SheetOptions): LayoutResult {
  const from = o.fromSerial ?? 1, to = o.toSerial ?? m.unitCount;
  const rangeError = !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to > m.unitCount || from > to
    ? `El rango debe estar entre 1 y ${m.unitCount}, con inicio menor o igual al término.` : null;
  const res = computeUnitsLayout(m.units.filter(u => u.serial >= from && u.serial <= to), o, rangeError);
  return res.ok ? { ...res, layout: { ...res.layout, fromSerial: from, toSerial: to } } : res;
}

/**
 * Distribución de una lista explícita de unidades, en el orden recibido (P2b la usa para cada SKU de una orden de
 * fabricación, con números no correlativos). No renumera: cada celda conserva el número de su unidad.
 */
export function computeUnitsLayout(units: ManifestUnit[], o: SheetOptions, extraError: string | null = null): LayoutResult {
  const errors: string[] = [], warnings: string[] = [];
  let w: number, h: number;
  if (o.format === "CUSTOM") {
    if (!inRange(o.customWidthMm, LIMITS.minPageMm, LIMITS.maxPageMm) || !inRange(o.customHeightMm, LIMITS.minPageMm, LIMITS.maxPageMm)) {
      errors.push(`La página personalizada debe medir entre ${LIMITS.minPageMm} y ${LIMITS.maxPageMm} mm por lado.`);
    }
    [w, h] = [o.customWidthMm ?? 0, o.customHeightMm ?? 0];
  } else if (o.format in PAGE_SIZES) {
    ({ widthMm: w, heightMm: h } = PAGE_SIZES[o.format]);
  } else return { ok: false, errors: ["Formato de página desconocido."] };
  // La página personalizada se usa tal como se indica (ancho × alto); A4 y A3 se orientan según la opción.
  if (o.format !== "CUSTOM") [w, h] = o.orientation === "landscape" ? [Math.max(w, h), Math.min(w, h)] : [Math.min(w, h), Math.max(w, h)];
  if (!inRange(o.qrMm, LIMITS.minQrMm, LIMITS.maxQrMm)) errors.push(`El QR debe medir entre ${LIMITS.minQrMm} y ${LIMITS.maxQrMm} mm.`);
  if (!Number.isInteger(o.quietModules) || o.quietModules < 4 || o.quietModules > 10) errors.push("La zona de silencio debe ser de 4 a 10 módulos.");
  if (!inRange(o.gapMm, 0, LIMITS.maxGapMm)) errors.push(`La separación debe estar entre 0 y ${LIMITS.maxGapMm} mm.`);
  if (!inRange(o.marginMm, LIMITS.minMarginMm, 100)) errors.push(`El margen debe estar entre ${LIMITS.minMarginMm} y 100 mm.`);
  if (!inRange(o.labelPt, LIMITS.minLabelPt, LIMITS.maxLabelPt)) errors.push(`El número debe medir entre ${LIMITS.minLabelPt} y ${LIMITS.maxLabelPt} pt.`);
  if (extraError) errors.push(extraError);
  else if (!units.length) errors.push("No hay unidades que distribuir.");
  if (errors.length) return { ok: false, errors };

  // Todas las URL de un lote Pet tienen el mismo largo → la misma versión de QR. Se verifica igualmente.
  const sizes = new Set(units.map(u => qrModules(u.qrUrl).size));
  const symbolModules = Math.max(...sizes);
  if (sizes.size > 1) warnings.push("Hay QR de distinta versión en el rango: se usa la zona de silencio del más denso.");
  const moduleMm = o.qrMm / symbolModules;
  const quietMm = moduleMm * o.quietModules;
  const labelHeightMm = o.labelPt / PT_PER_MM * 1.2 + LABEL_GAP_MM;
  const cellWidthMm = o.qrMm + 2 * quietMm;
  const cellHeightMm = cellWidthMm + labelHeightMm;
  const usableW = w - 2 * o.marginMm, usableH = h - 2 * o.marginMm - HEADER_MM - FOOTER_MM;
  const cols = Math.floor((usableW + o.gapMm) / (cellWidthMm + o.gapMm));
  const rows = Math.floor((usableH + o.gapMm) / (cellHeightMm + o.gapMm));
  if (cols < 1 || rows < 1) return { ok: false, errors: ["El QR con su zona de silencio no cabe en la página con estos márgenes."] };
  if (moduleMm < MODULE_WARNING_MM) warnings.push(`Módulo de ${moduleMm.toFixed(2)} mm: bajo ${MODULE_WARNING_MM} mm la lectura con cámaras puede empeorar. Valida una prueba impresa.`);
  const perPage = cols * rows;
  return { ok: true, warnings, layout: {
    pageWidthMm: w, pageHeightMm: h, symbolModules, moduleMm, quietMm, cellWidthMm, cellHeightMm, labelHeightMm,
    cols, rows, perPage, units, pages: Math.ceil(units.length / perPage), fromSerial: units[0].serial, toSerial: units[units.length - 1].serial,
  } };
}

/** Posición (mm, origen arriba-izquierda) de la celda i dentro de su página. */
export function cellOrigin(layout: Layout, o: SheetOptions, indexInPage: number) {
  const col = indexInPage % layout.cols, row = Math.floor(indexInPage / layout.cols);
  return { xMm: o.marginMm + col * (layout.cellWidthMm + o.gapMm), yMm: o.marginMm + HEADER_MM + row * (layout.cellHeightMm + o.gapMm) };
}

/** Número de fabricación visible: sin la referencia del lote (ya figura en el encabezado de cada página). */
export const serialText = (u: ManifestUnit) => u.label.slice(u.label.lastIndexOf("-") + 1);

/** Solo caracteres que Helvetica estándar (WinAnsi) puede codificar. */
export const pdfSafe = (s: string) => s.replace(/[^\x20-\x7E\xA0-\xFF–—…]/g, "?");

export type SheetResult = { bytes: Uint8Array; pages: number; units: number; filename: string };

type PdfLib = typeof import("pdf-lib");
type PdfDoc = Awaited<ReturnType<PdfLib["PDFDocument"]["create"]>>;
/** Línea del encabezado de una página de QR, a `dyMm` bajo el margen superior. */
export type HeaderLine = { text: string; dyMm: number; size: number; bold?: boolean };
export type SheetContext = { lib: PdfLib; pdf: PdfDoc; regular: PDFFont; bold: PDFFont };

export async function createSheetContext(meta: { title: string; subject: string; creator: string }): Promise<SheetContext> {
  const lib = await import("pdf-lib");
  const pdf = await lib.PDFDocument.create({ updateMetadata: false });
  pdf.setTitle(meta.title);
  pdf.setSubject(meta.subject);
  pdf.setCreator(meta.creator);
  pdf.setProducer(`${meta.creator} (pdf-lib)`);
  const regular = await pdf.embedFont(lib.StandardFonts.Helvetica);
  const bold = await pdf.embedFont(lib.StandardFonts.HelveticaBold);
  return { lib, pdf, regular, bold };
}

/** Escribe texto con el origen arriba-izquierda en mm (solo caracteres WinAnsi). */
export function drawTextMm(ctx: SheetContext, page: ReturnType<PdfDoc["addPage"]>, s: string, xMm: number, yTopMm: number, size: number, bold = false, pageHeightMm?: number) {
  // Altura exacta en puntos (sin el redondeo del MediaBox), igual que el generador P2a original.
  const H = pageHeightMm === undefined ? page.getHeight() : mmToPt(pageHeightMm);
  page.drawText(pdfSafe(s), { x: r3(mmToPt(xMm)), y: r3(H - mmToPt(yTopMm) - size * 0.8), size, font: bold ? ctx.bold : ctx.regular, color: ctx.lib.cmyk(0, 0, 0, 1) });
}

/** Barra de control de escala de 50 mm y nota al pie, en la posición estándar de la página. */
export function drawScaleBar(ctx: SheetContext, page: ReturnType<PdfDoc["addPage"]>, o: SheetOptions, pageHeightMm: number, note: string) {
  const black = ctx.lib.cmyk(0, 0, 0, 1), H = mmToPt(pageHeightMm);
  const barY = pageHeightMm - o.marginMm - 2.5;
  const x1 = mmToPt(o.marginMm), x2 = mmToPt(o.marginMm + 50), y = H - mmToPt(barY);
  page.drawLine({ start: { x: r3(x1), y: r3(y) }, end: { x: r3(x2), y: r3(y) }, thickness: 0.6, color: black });
  for (let t = 0; t <= 50; t += 10) page.drawLine({ start: { x: r3(mmToPt(o.marginMm + t)), y: r3(y) }, end: { x: r3(mmToPt(o.marginMm + t)), y: r3(y + mmToPt(t % 50 ? 1.2 : 2.2)) }, thickness: 0.4, color: black });
  drawTextMm(ctx, page, note, o.marginMm + 53, barY - 1.6, 6, false, pageHeightMm);
}

export const SCALE_NOTE = "Control de escala: esta barra debe medir 50 mm impresa. · Contiene solo datos públicos: sin códigos privados ni datos personales.";

/** Operadores PDF de un QR vectorial: fondo blanco de `cellMm` y módulos en negro 100 % K. Origen arriba-izquierda en mm; `H` en puntos. */
export function qrSymbolOps(lib: PdfLib, url: string, xMm: number, yMm: number, qrMm: number, quietMm: number, cellMm: number, H: number) {
  const { setFillingCmykColor, rectangle, fill } = lib;
  const { size, data } = qrModules(url);
  // Zona de silencio + fondo del símbolo, en blanco (0 % de tinta) para que no la cubra un fondo de color.
  const ops = [setFillingCmykColor(0, 0, 0, 0),
    rectangle(r3(mmToPt(xMm)), r3(H - mmToPt(yMm + cellMm)), r3(mmToPt(cellMm)), r3(mmToPt(cellMm))), fill()];
  // Módulos oscuros: un trazado compuesto por QR (un objeto por QR en Illustrator / CorelDRAW).
  ops.push(setFillingCmykColor(0, 0, 0, 1));
  const mod = qrMm / size, x0 = xMm + quietMm, y0 = yMm + quietMm;
  for (let row = 0; row < size; row++) {
    let col = 0;
    while (col < size) {
      if (!data[row * size + col]) { col++; continue; }
      const start = col;
      while (col < size && data[row * size + col]) col++;
      ops.push(rectangle(r3(mmToPt(x0 + start * mod)), r3(H - mmToPt(y0 + (row + 1) * mod)), r3(mmToPt((col - start) * mod)), r3(mmToPt(mod))));
    }
  }
  ops.push(fill());
  return ops;
}

/**
 * Dibuja las páginas de QR de una distribución ya calculada. Cada QR es un trazado compuesto en negro 100 % K sobre
 * su zona de silencio blanca; bajo cada uno, su número de fabricación permanente.
 */
export function drawQrPages(ctx: SheetContext, L: Layout, o: SheetOptions,
  header: (page: number, slice: ManifestUnit[]) => HeaderLine[], footerNote = SCALE_NOTE) {
  const { lib, pdf, bold } = ctx;
  const { pushGraphicsState, popGraphicsState, cmyk } = lib;
  const black = cmyk(0, 0, 0, 1);
  const W = mmToPt(L.pageWidthMm), H = mmToPt(L.pageHeightMm);
  for (let p = 0; p < L.pages; p++) {
    const page = pdf.addPage([r3(W), r3(H)]);
    const slice = L.units.slice(p * L.perPage, (p + 1) * L.perPage);
    for (const line of header(p, slice)) drawTextMm(ctx, page, line.text, o.marginMm, o.marginMm + line.dyMm, line.size, line.bold, L.pageHeightMm);

    const ops = [pushGraphicsState()];
    slice.forEach((u, i) => {
      const { xMm, yMm } = cellOrigin(L, o, i);
      ops.push(...qrSymbolOps(lib, u.qrUrl, xMm, yMm, o.qrMm, (L.cellWidthMm - o.qrMm) / 2, L.cellWidthMm, H));
    });
    ops.push(popGraphicsState());
    // Por bloques: una página A3 con QR pequeños supera las decenas de miles de operadores y un único
    // `pushOperators(...ops)` excedería el límite de argumentos de la pila de JavaScript.
    for (let i = 0; i < ops.length; i += 4096) page.pushOperators(...ops.slice(i, i + 4096));

    // Número de fabricación bajo cada QR, fuera de la zona de silencio.
    slice.forEach((u, i) => {
      const { xMm, yMm } = cellOrigin(L, o, i);
      const label = serialText(u), width = bold.widthOfTextAtSize(label, o.labelPt);
      page.drawText(label, { x: r3(mmToPt(xMm + L.cellWidthMm / 2) - width / 2), y: r3(H - mmToPt(yMm + L.cellWidthMm + LABEL_GAP_MM) - o.labelPt * 0.8), size: o.labelPt, font: bold, color: black });
    });

    // Pie: barra de control de escala de 50 mm y declaración de contenido.
    drawScaleBar(ctx, page, o, L.pageHeightMm, footerNote);
  }
}

/**
 * Plancha de un lote completo (P2a). Desde E1.8 ninguna pantalla la ofrece: los archivos para el proveedor salen de una orden
 * emitida (order-package.ts). Se conserva como referencia probada de la geometría que comparten las órdenes.
 */
export async function renderSheetPdf(m: Manifest, o: SheetOptions): Promise<SheetResult> {
  const res = computeLayout(m, o);
  if (!res.ok) throw new Error(res.errors.join(" "));
  const L = res.layout;
  const ctx = await createSheetContext({ title: `${m.batch.ref} · QR de producción ${L.fromSerial}-${L.toSerial}`, subject: `Manifiesto SHA-256 ${m.sha256}`, creator: "SmartNFC Core P2a" });
  const total = m.unitCount;
  drawQrPages(ctx, L, o, (p, slice) => [
    // Encabezado: identifica el lote en cada página.
    { text: `SmartNFC Pet · QR de producción · ${m.batch.ref}`, dyMm: 0, size: 8.5, bold: true },
    { text: `${m.batch.label} · Unidades ${serialText(slice[0])}–${serialText(slice[slice.length - 1])} (rango ${L.fromSerial}–${L.toSerial} de ${total}) · Página ${p + 1} de ${L.pages}`, dyMm: 4.2, size: 7 },
    { text: `QR ${o.qrMm} mm (módulo ${L.moduleMm.toFixed(3)} mm) + zona de silencio ${L.quietMm.toFixed(2)} mm · Imprimir al 100 %, sin ajustar a la página · Manifiesto SHA-256 ${m.sha256.slice(0, 16)}…`, dyMm: 7.6, size: 6 },
  ]);
  const bytes = await ctx.pdf.save({ useObjectStreams: false });
  const fmt = o.format === "CUSTOM" ? `${L.pageWidthMm}x${L.pageHeightMm}mm` : o.format;
  const pad = (n: number) => String(n).padStart(Math.max(4, String(total).length), "0");
  return { bytes, pages: L.pages, units: L.units.length, filename: `${m.batch.ref}-QR-${pad(L.fromSerial)}-${pad(L.toSerial)}-${fmt}-${o.qrMm}mm.pdf` };
}
