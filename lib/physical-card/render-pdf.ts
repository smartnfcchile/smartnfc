// C2b · PDF con el dibujador común (lib/physical-card/render.ts): las mismas formas, posiciones y colores que la vista
// previa y el SVG. Usa pdf-lib (ya instalado) y sus fuentes estándar (Helvetica, Times, Courier): sin fuentes externas.
// Página = lienzo CR80 con 3 mm de sangrado; TrimBox y BleedBox declaran el corte. No certifica aptitud industrial:
// dimensiones, sangrado y especificaciones se confirman con el proveedor de impresión.
import { LineCapStyle, PDFDocument, StandardFonts, appendBezierCurve, clip, closePath, endPath, lineTo, moveTo, popGraphicsState, pushGraphicsState, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { qrSvg } from "../qr/svg";
import { CR80_FORMAT, canvasOf, layoutCard, type FontFamily, type PhysicalFormat, type RenderOptions, type Shape } from "./render";
import type { CardSideDesign } from "./templates";

const K = 72 / 25.4; // puntos por milímetro
const color = (hex?: string) => { const v = (hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : "#000000").slice(1); return rgb(parseInt(v.slice(0, 2), 16) / 255, parseInt(v.slice(2, 4), 16) / 255, parseInt(v.slice(4, 6), 16) / 255); };
const FONTS: Record<FontFamily, [StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold], serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold], mono: [StandardFonts.Courier, StandardFonts.CourierBold],
};
const roundRect = (x: number, y: number, w: number, h: number, r = 0) => r
  ? `M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`
  : `M${x} ${y}H${x + w}V${y + h}H${x}Z`;

/** Originales de producción por referencia (`ref` de la forma) o, en diseños anteriores, por `src`. Solo PNG y JPG. */
export type PdfImages = Record<string, { bytes: Uint8Array; type: "png" | "jpeg" }>;
const KAPPA = 0.5522847498;

async function drawShapes(pdf: PDFDocument, page: PDFPage, shapes: Shape[], images: PdfImages, font: (f: FontFamily, bold: boolean) => Promise<PDFFont>, embedded: Map<Uint8Array, PDFImage>) {
  const pageH = page.getHeight();
  const embed = async (i: PdfImages[string]) => { if (!embedded.has(i.bytes)) embedded.set(i.bytes, i.type === "png" ? await pdf.embedPng(i.bytes) : await pdf.embedJpg(i.bytes)); return embedded.get(i.bytes)!; };
  const path = (d: string, o: { fill?: string; stroke?: string; sw?: number; op?: number }) => page.drawSvgPath(d, {
    x: 0, y: pageH, scale: K, ...(o.fill ? { color: color(o.fill), opacity: o.op ?? 1 } : {}),
    ...(o.stroke ? { borderColor: color(o.stroke), borderWidth: o.sw ?? 0.3, /* trazado ya escalado (scale: K): grosor en mm */ borderOpacity: o.op ?? 1, borderLineCap: LineCapStyle.Round } : {}),
  });
  for (const s of shapes) {
    if (s.t === "rect") path(roundRect(s.x, s.y, s.w, s.h, s.r), s);
    else if (s.t === "path") path(s.d, s);
    else if (s.t === "circle") page.drawCircle({ x: s.cx * K, y: pageH - s.cy * K, size: s.r * K, color: color(s.fill), opacity: s.op ?? 1 });
    else if (s.t === "text") {
      const f = await font(s.family, s.bold);
      const charset = new Set(f.getCharacterSet());
      const text = [...s.text].map(c => (charset.has(c.codePointAt(0)!) ? c : c === "…" ? "..." : "?")).join("");
      const size = s.size * K, w = f.widthOfTextAtSize(text, size);
      const x = s.x * K - (s.anchor === "middle" ? w / 2 : s.anchor === "end" ? w : 0);
      page.drawText(text, { x, y: pageH - s.y * K, size, font: f, color: color(s.fill), opacity: s.op ?? 1 });
    } else if (s.t === "qr") {
      const q = qrSvg(s.value, 2);
      path(roundRect(s.x - 1, s.y - 1, s.size + 2, s.size + 2 + (s.sample ? 2.6 : 0), 1.2), { fill: "#ffffff" });
      page.drawSvgPath(q.path, { x: s.x * K, y: pageH - s.y * K, scale: (s.size / q.size) * K, color: color("#0F172A") });
      if (s.sample) {
        const f = await font("sans", true), size = 1.7 * K, label = "QR DE MUESTRA";
        page.drawText(label, { x: (s.x + s.size / 2) * K - f.widthOfTextAtSize(label, size) / 2, y: pageH - (s.y + s.size + 1.9) * K, size, font: f, color: color("#DC2626") });
      }
    } else if (s.t === "image" && s.place && images[s.ref ?? s.src]) {
      // C2b.2 · Original de producción en el MISMO rectángulo que la vista previa, recortado a su zona (rectángulo o
      // círculo) con un trazado de recorte nativo del PDF. El original no se re-codifica (PNG/JPG se incrustan tal cual).
      const img = await embed(images[s.ref ?? s.src]);
      const X = (v: number) => v * K, Y = (v: number) => pageH - v * K;
      const ops = [pushGraphicsState()];
      if (s.clip === "circle") {
        const cx = s.x + s.w / 2, cy = s.y + s.h / 2, r = s.w / 2, k = r * KAPPA;
        ops.push(moveTo(X(cx + r), Y(cy)),
          appendBezierCurve(X(cx + r), Y(cy + k), X(cx + k), Y(cy + r), X(cx), Y(cy + r)),
          appendBezierCurve(X(cx - k), Y(cy + r), X(cx - r), Y(cy + k), X(cx - r), Y(cy)),
          appendBezierCurve(X(cx - r), Y(cy - k), X(cx - k), Y(cy - r), X(cx), Y(cy - r)),
          appendBezierCurve(X(cx + k), Y(cy - r), X(cx + r), Y(cy - k), X(cx + r), Y(cy)));
      } else ops.push(moveTo(X(s.x), Y(s.y)), lineTo(X(s.x + s.w), Y(s.y)), lineTo(X(s.x + s.w), Y(s.y + s.h)), lineTo(X(s.x), Y(s.y + s.h)));
      ops.push(closePath(), clip(), endPath());
      page.pushOperators(...ops);
      page.drawImage(img, { x: X(s.place.x), y: Y(s.place.y + s.place.h), width: s.place.w * K, height: s.place.h * K });
      page.pushOperators(popGraphicsState());
    } else if (s.t === "image" && images[s.src]) {
      // Diseños anteriores (sin encuadre): encaje automático.
      const img = await embed(images[s.src]);
      const d = s.fit === "contain" ? img.scaleToFit(s.w * K, s.h * K) : { width: s.w * K, height: s.h * K };
      page.drawImage(img, { x: s.x * K, y: pageH - s.y * K - (s.h * K + d.height) / 2, width: d.width, height: d.height });
    }
  }
}

/** PDF de cualquier formato físico: una página por cara, con caja de sangrado y de corte. */
export async function renderShapesPdf(pages: Shape[][], format: PhysicalFormat, opts: { title?: string; subject: string; images?: PdfImages }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const cache = new Map<string, PDFFont>();
  const embedded = new Map<Uint8Array, PDFImage>(); // una imagen compartida por varias caras se incrusta una sola vez
  const font = async (f: FontFamily, bold: boolean) => { const name = FONTS[f][bold ? 1 : 0]; if (!cache.has(name)) cache.set(name, await pdf.embedFont(name)); return cache.get(name)!; };
  const c = canvasOf(format);
  for (const shapes of pages) {
    const page = pdf.addPage([c.w * K, c.h * K]);
    page.setBleedBox(0, 0, c.w * K, c.h * K);
    page.setTrimBox(format.bleed * K, format.bleed * K, format.trimW * K, format.trimH * K);
    await drawShapes(pdf, page, shapes, opts.images ?? {}, font, embedded);
  }
  if (opts.title) pdf.setTitle(opts.title);
  pdf.setSubject(opts.subject);
  pdf.setProducer("SmartNFC");
  return pdf.save();
}

/** PDF de dos páginas (frente y reverso) con el dibujador común. */
export function renderCardPdf(sides: CardSideDesign[], opts: RenderOptions & { title?: string; images?: PdfImages }): Promise<Uint8Array> {
  return renderShapesPdf(sides.map(side => layoutCard(side, opts).shapes), CR80_FORMAT, { title: opts.title, images: opts.images, subject: "Tarjeta SmartNFC CR80 (85,6 × 53,98 mm) con 3 mm de sangrado" });
}
