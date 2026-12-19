// SmartNFC Core · P2b. PDF de una orden de fabricación: portada-resumen para el fabricante + planchas de QR
// vectoriales agrupadas por SKU (generador P2a). Módulo puro y determinista: la misma orden congelada produce
// siempre los mismos bytes. Solo datos públicos de la orden: nunca códigos privados ni datos personales.
import {
  SCALE_NOTE, computeUnitsLayout, createSheetContext, drawQrPages, drawScaleBar, drawTextMm, pdfSafe, type SheetContext,
} from "./qr-sheet";
import {
  DEMO_MARK, asManifestUnit, compressSerials, dimensionsText, orderFilenames, pieceFitWarning, sheetOptionsFor, specText,
  type ManufacturingOrder, type OrderSku,
} from "./manufacturing-order";
import { CANCELLED_FILE_PREFIX, CANCELLED_MARK } from "./order-rules";

export type OrderPdfResult = { bytes: Uint8Array; pages: number; units: number; filename: string; sections: { sku: string; pages: number; units: number }[] };

const fmtIssued = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;

/** Recorta un texto para que quepa en `maxPt` puntos con la fuente indicada (añade «…»). */
function fit(ctx: SheetContext, s: string, size: number, maxPt: number, bold = false) {
  const font = bold ? ctx.bold : ctx.regular;
  let t = pdfSafe(s);
  if (font.widthOfTextAtSize(t, size) <= maxPt) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}…`, size) > maxPt) t = t.slice(0, -1);
  return `${t}…`;
}
/** Divide un texto en líneas que caben en `maxPt`. */
function wrap(ctx: SheetContext, s: string, size: number, maxPt: number, bold = false) {
  const font = bold ? ctx.bold : ctx.regular, out: string[] = [];
  let line = "";
  for (const word of pdfSafe(s).split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxPt || !line) line = next;
    else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out.flatMap(l => font.widthOfTextAtSize(l, size) <= maxPt ? [l] : [fit(ctx, l, size, maxPt, bold)]);
}
const mm = (pt: number) => pt * 25.4 / 72;

/**
 * Genera el PDF de la orden. Con `onlySku` produce el extracto de un único modelo (portada + sus planchas).
 * Con `coverOnly`, solo la portada-resumen. Una orden cancelada NUNCA incluye planchas: su PDF es un registro, no un arte (E1.8).
 * La orden debe haber pasado por buildOrder o parseOrder: aquí no se revalida su huella.
 */
export async function renderOrderPdf(order: ManufacturingOrder, opts: { onlySku?: string; coverOnly?: boolean; /** E1.7: marca todas las páginas como orden cancelada. */ cancelled?: boolean } = {}): Promise<OrderPdfResult> {
  const coverOnly = !!opts.coverOnly || !!opts.cancelled;
  const skus = opts.onlySku ? order.skus.filter(s => s.sku === opts.onlySku) : order.skus;
  if (!skus.length) throw new Error("El SKU indicado no forma parte de la orden.");
  const sections = skus.map(s => {
    const units = order.units.filter(u => u.sku === s.sku);
    const o = sheetOptionsFor(order.print, s.qrMm);
    const res = computeUnitsLayout(units.map(asManifestUnit), o);
    if (!res.ok) throw new Error(`${s.sku}: ${res.errors.join(" ")}`);
    return { sku: s, units, o, L: res.layout };
  });
  const demo = `${opts.cancelled ? `${CANCELLED_MARK} · ` : ""}${order.demo ? `${DEMO_MARK} · ` : ""}`;
  const ctx = await createSheetContext({
    title: `${demo}${order.orderId}${opts.onlySku ? ` · ${opts.onlySku}` : ""}`,
    subject: `Orden SHA-256 ${order.sha256} · Manifiesto SHA-256 ${order.batch.manifestSha256}`,
    creator: "SmartNFC Core P2b",
  });
  const first = sections[0];
  const pageW = first.L.pageWidthMm, pageH = first.L.pageHeightMm, margin = first.o.marginMm;
  const footer = `${demo}${SCALE_NOTE}`;
  const coverPages = drawCover(ctx, order, skus, sections.map(s => ({ sku: s.sku.sku, pages: s.L.pages, moduleMm: s.L.moduleMm, quietMm: s.L.quietMm, cellMm: s.L.cellWidthMm })),
    { pageW, pageH, margin, o: first.o, footer, onlySku: opts.onlySku, cancelled: opts.cancelled, coverOnly });

  for (const { sku, units, o, L } of coverOnly ? [] : sections) {
    drawQrPages(ctx, L, o, (p, slice) => {
      const maxPt = (L.pageWidthMm - 2 * o.marginMm) * 72 / 25.4;
      return [
        { text: fit(ctx, `${demo}SmartNFC Pet · Orden ${order.orderId} · Lote ${order.batch.ref}`, 8.5, maxPt, true), dyMm: 0, size: 8.5, bold: true },
        { text: fit(ctx, `${sku.sku} · ${sku.name} · ${dimensionsText(sku)} · ${units.length} unidades · Página ${p + 1} de ${L.pages} del modelo · Números en esta página: ${compressSerials(slice.map(u => u.serial))}`, 7, maxPt), dyMm: 4.2, size: 7 },
        { text: fit(ctx, `QR ${sku.qrMm} mm sin zona de silencio (módulo ${L.moduleMm.toFixed(3)} mm) + zona de silencio ${L.quietMm.toFixed(2)} mm · Imprimir al 100 %, sin ajustar a la página · Orden SHA-256 ${order.sha256.slice(0, 16)}… · Manifiesto ${order.batch.manifestSha256.slice(0, 16)}…`, 6, maxPt), dyMm: 7.6, size: 6 },
      ];
    }, "");
  }
  for (const page of ctx.pdf.getPages()) drawFooter(ctx, page, first.o, pageW, pageH, footer);
  const bytes = await ctx.pdf.save({ useObjectStreams: false });
  const units = sections.reduce((n, s) => n + s.units.length, 0);
  return { bytes, pages: coverPages + (coverOnly ? 0 : sections.reduce((n, s) => n + s.L.pages, 0)), units,
    filename: `${opts.cancelled ? CANCELLED_FILE_PREFIX : ""}${coverOnly ? orderFilenames(order).summary : orderFilenames(order).pdf(opts.onlySku)}`,
    sections: sections.map(s => ({ sku: s.sku.sku, pages: s.L.pages, units: s.units.length })) };
}

/** Nota al pie junto a la barra de 50 mm, ajustada al ancho disponible (hasta dos líneas; nunca sale de la página). */
function drawFooter(ctx: SheetContext, page: ReturnType<SheetContext["pdf"]["addPage"]>, o: ReturnType<typeof sheetOptionsFor>, pageW: number, pageH: number, note: string) {
  const barY = pageH - o.marginMm - 2.5, maxPt = (pageW - 2 * o.marginMm - 53) * 72 / 25.4;
  const lines = wrap(ctx, note, 6, maxPt).slice(0, 2);
  lines.forEach((l, i) => drawTextMm(ctx, page, l, o.marginMm + 53, barY - 1.6 - (lines.length - 1 - i) * 2.4, 6, false, pageH));
}

type CoverGeom = { pageW: number; pageH: number; margin: number; o: ReturnType<typeof sheetOptionsFor>; footer: string; onlySku?: string; cancelled?: boolean; coverOnly?: boolean };

/** Portada-resumen (una o más páginas si la tabla no cabe). Devuelve la cantidad de páginas. */
function drawCover(ctx: SheetContext, order: ManufacturingOrder, skus: OrderSku[],
  info: { sku: string; pages: number; moduleMm: number; quietMm: number; cellMm: number }[], g: CoverGeom) {
  const { pdf } = ctx;
  const W = g.pageW * 72 / 25.4, H = g.pageH * 72 / 25.4;
  const usable = g.pageW - 2 * g.margin, usablePt = usable * 72 / 25.4;
  const bottom = g.pageH - g.margin - 12;
  let page = pdf.addPage([Math.round(W * 1000) / 1000, Math.round(H * 1000) / 1000]), pages = 1, y = g.margin;
  const T = (s: string, x: number, size: number, bold = false) => drawTextMm(ctx, page, s, g.margin + x, y, size, bold, g.pageH);
  const newPage = () => {
    drawScaleBar(ctx, page, g.o, g.pageH, "");
    page = pdf.addPage([Math.round(W * 1000) / 1000, Math.round(H * 1000) / 1000]); pages++; y = g.margin;
    T(fit(ctx, `${g.cancelled ? `${CANCELLED_MARK} · ` : ""}${order.demo ? `${DEMO_MARK} · ` : ""}Orden ${order.orderId} · resumen (continuación)`, 8, usablePt, true), 0, 8, true); y += 7;
  };
  const need = (h: number) => { if (y + h > bottom) newPage(); };
  const para = (s: string, size: number, bold = false, indent = 0) => {
    for (const line of wrap(ctx, s, size, usablePt - indent * 72 / 25.4, bold)) { need(mm(size) * 1.45); T(line, indent, size, bold); y += mm(size) * 1.45; }
  };

  if (g.cancelled) { T(CANCELLED_MARK, 0, 18, true); y += 9; para("Copia histórica de una orden cancelada, sin planchas de QR. No fabricar.", 8, true); y += 2; }
  if (order.demo) { T(DEMO_MARK, 0, 20, true); y += 10; para("Orden ficticia generada fuera de producción. No enviar al fabricante ni fabricar.", 8, true); y += 2; }
  T("SmartNFC · ORDEN DE FABRICACIÓN", 0, 15, true); y += 8;
  if (g.coverOnly && !g.cancelled) { para("RESUMEN: las planchas de QR de cada modelo van en archivos separados.", 9, true); y += 1; }
  if (g.onlySku) { para(`EXTRACTO: solo el modelo ${g.onlySku} (${skus[0].quantity} de ${order.totalUnits} unidades de la orden).`, 9, true); y += 1; }
  para(`Orden ${order.orderId} · Revisión ${order.revision} · Formato ${order.format} v${order.version}`, 8.5, true);
  para(`Emitida: ${fmtIssued(order.issuedAt)} · Fabricante: ${order.manufacturer ?? "no indicado"}`, 8.5);
  para(`Lote ${order.batch.ref} · ${order.batch.label} · ${order.batch.unitCount} identidades registradas en el lote`, 8.5);
  para(`Total de unidades de esta orden: ${order.totalUnits} · Modelos: ${order.skus.length}`, 8.5, true);
  y += 3;

  // Tabla por SKU. Columnas en mm relativas al ancho útil (A4 vertical ≈ 190 mm).
  const cols = [{ k: "SKU", w: 0.13 }, { k: "Modelo", w: 0.30 }, { k: "Dimensiones", w: 0.12 }, { k: "Especificación", w: 0.25 }, { k: "QR", w: 0.08 }, { k: "Cantidad", w: 0.12 }];
  const xs = cols.reduce<number[]>((a, c, i) => [...a, i ? a[i - 1] + cols[i - 1].w * usable : 0], []);
  const row = (cells: string[], size: number, bold = false) => {
    need(mm(size) * 1.5);
    cells.forEach((c, i) => T(fit(ctx, c, size, cols[i].w * usablePt - 4, bold), xs[i], size, bold));
    y += mm(size) * 1.5;
  };
  row(cols.map(c => c.k), 7.5, true);
  page.drawLine({ start: { x: g.margin * 72 / 25.4, y: H - y * 72 / 25.4 }, end: { x: (g.margin + usable) * 72 / 25.4, y: H - y * 72 / 25.4 }, thickness: 0.5, color: ctx.lib.cmyk(0, 0, 0, 1) });
  y += 1.5;
  for (const s of skus) {
    const i = info.find(x => x.sku === s.sku);
    row([s.sku, s.name, dimensionsText(s), s.specStatus === "CONFIRMED" ? "Confirmada" : "Referencial", `${s.qrMm} mm`, String(s.quantity)], 7.5, false);
    para(specText(s), 6.5, false, 2);
    para(`Números de fabricación: ${s.serials}`, 6.5, false, 2);
    if (i) para(`Plancha: QR ${s.qrMm} mm + zona de silencio ${i.quietMm.toFixed(2)} mm por lado (celda ${i.cellMm.toFixed(1)} mm, módulo ${i.moduleMm.toFixed(3)} mm) · ${i.pages} página(s)`, 6.5, false, 2);
    const fit = i && pieceFitWarning(s.qrMm, i.cellMm, s);
    if (fit) para(`AVISO: ${fit}`, 6.5, true, 2);
    y += 1.5;
  }
  row(["TOTAL", "", "", "", "", String(skus.reduce((n, s) => n + s.quantity, 0))], 8, true);
  y += 3;
  para("Observaciones:", 8, true);
  para(order.notes ?? "Sin observaciones.", 8);
  y += 2;
  para("Huella SHA-256 del manifiesto original (numeración aprobada):", 7.5, true);
  para(order.batch.manifestSha256, 7.5);
  para("Huella SHA-256 de esta orden de fabricación:", 7.5, true);
  para(order.sha256, 7.5);
  y += 2;
  para("Instrucciones:", 8, true);
  for (const s of [
    "Imprimir al 100 % (tamaño real), sin «ajustar a la página». Verifique que la barra de control mida 50 mm.",
    "El tamaño de QR indicado es el del símbolo SIN zona de silencio; la zona de silencio (blanca) se añade alrededor y no debe recortarse ni cubrirse.",
    "Cada QR lleva debajo su número de fabricación permanente. La agrupación por modelo no altera la numeración.",
    `Especificaciones «Referencial»: material, chip y tamaño mínimo de QR están pendientes de validación física y no son definitivos.`,
    "Este documento contiene solo datos públicos: sin códigos privados de activación ni datos personales.",
  ]) para(`- ${s}`, 7, false, 1);
  drawScaleBar(ctx, page, g.o, g.pageH, "");
  return pages;
}
