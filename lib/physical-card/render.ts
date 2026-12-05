// C2b · Dibujador común de tarjetas: UNA sola geometría (en milímetros) para la vista previa, el SVG y el PDF.
// Cada plantilla («layout») devuelve formas simples (rectángulos, trazados, círculos, textos, QR, imágenes) sobre el
// lienzo CR80 con sangrado. Los renderizadores (SVG aquí y PDF en render-pdf.ts) solo traducen esas formas.
// Lee CardSideDesign tal como está guardado: los diseños existentes del editor privado no se modifican.
import { qrSvg } from "../qr/svg";
import type { CardSideDesign } from "./templates";

/** Formato CR80 (mm) con 3 mm de sangrado por lado y 3 mm de margen de seguridad dentro del corte. */
export const CARD = { trimW: 85.6, trimH: 53.98, bleed: 3, safe: 3 } as const;
export const CANVAS = { w: CARD.trimW + CARD.bleed * 2, h: CARD.trimH + CARD.bleed * 2 } as const;
export const SAFE = { x0: CARD.bleed + CARD.safe, y0: CARD.bleed + CARD.safe, x1: CANVAS.w - CARD.bleed - CARD.safe, y1: CANVAS.h - CARD.bleed - CARD.safe };
const W = CANVAS.w, H = CANVAS.h;

/**
 * L1 · Formato físico de impresión (mm). La tarjeta CR80 es el formato predeterminado: sus salidas no cambian.
 * `provisional` enumera las medidas aún no confirmadas por el fabricante (se muestran como tales en Studio).
 */
export type PhysicalFormat = { id: string; name: string; trimW: number; trimH: number; bleed: number; safe: number; provisional?: readonly string[] };
export const CR80_FORMAT: PhysicalFormat = { id: "CR80", name: "Tarjeta CR80", trimW: CARD.trimW, trimH: CARD.trimH, bleed: CARD.bleed, safe: CARD.safe };
export const canvasOf = (f: PhysicalFormat) => ({ w: f.trimW + f.bleed * 2, h: f.trimH + f.bleed * 2 });
export const safeOf = (f: PhysicalFormat) => { const c = canvasOf(f), m = f.bleed + f.safe; return { x0: m, y0: m, x1: c.w - m, y1: c.h - m }; };

export type FontFamily = "sans" | "serif" | "mono";
export const FONT_STACK: Record<FontFamily, string> = {
  sans: "Helvetica, Arial, sans-serif", serif: "'Times New Roman', Times, serif", mono: "'Courier New', Courier, monospace",
};
export type Shape =
  | { t: "rect"; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; sw?: number; r?: number; op?: number }
  | { t: "path"; d: string; fill?: string; stroke?: string; sw?: number; op?: number }
  | { t: "circle"; cx: number; cy: number; r: number; fill: string; op?: number }
  | { t: "text"; x: number; y: number; text: string; size: number; bold: boolean; family: FontFamily; fill: string; anchor: "start" | "middle" | "end"; op?: number }
  | { t: "qr"; x: number; y: number; size: number; value: string; sample: boolean }
  // x/y/w/h: zona de recorte. `place` (C2b.2): rectángulo exacto donde se dibuja la imagen (sin deformar); `ref`: id del
  // original para el PDF/PNG de producción. Sin `place` (diseños anteriores): encaje automático como antes.
  | { t: "image"; x: number; y: number; w: number; h: number; src: string; clip: "rect" | "circle"; fit?: "cover" | "contain"; place?: Rect; ref?: string };
export type Rect = { x: number; y: number; w: number; h: number };
export type RenderIssue = { code: "overflow"; field: string };
/** C2b.2 · Encuadre de una imagen: tamaño natural (px), escala y posición (−1…1) dentro de su zona. */
export type ImageFit = { w: number; h: number; scale: number; x: number; y: number; ref?: string };

// ---------- Encuadre de imágenes (común a vista previa, SVG, PDF y PNG) ----------
const clamp1 = (v: number) => Math.max(-1, Math.min(1, Number.isFinite(v) ? v : 0));
/** Cubre la zona (recorta lo que sobra, nunca deforma). `zoom` ≥ 1 acerca; x/y eligen qué parte se ve. */
export function coverPlace(zone: Rect, f: ImageFit): Rect {
  const s = Math.max(zone.w / f.w, zone.h / f.h) * Math.max(1, f.scale || 1);
  const w = f.w * s, h = f.h * s;
  return { x: zone.x + (zone.w - w) * (1 + clamp1(f.x)) / 2, y: zone.y + (zone.h - h) * (1 + clamp1(f.y)) / 2, w, h };
}
/** Cabe completa dentro de la zona (logos con transparencia). `scale` ≤ 1 la achica; x/y la mueven sin salir de la zona. */
export function containPlace(zone: Rect, f: ImageFit): Rect {
  const s = Math.min(zone.w / f.w, zone.h / f.h) * Math.max(0.2, Math.min(1, f.scale || 1));
  const w = f.w * s, h = f.h * s;
  return { x: zone.x + (zone.w - w) * (1 + clamp1(f.x)) / 2, y: zone.y + (zone.h - h) * (1 + clamp1(f.y)) / 2, w, h };
}
/** Resolución efectiva (ppp) de una imagen de `px` de ancho dibujada en `place` (mm). Referencia de impresión: 300. */
export const effectiveDpi = (pxW: number, place: Rect) => Math.round(pxW / (place.w / 25.4));
/** Zona del logo dentro del bloque de texto (C2b.2) y del fondo en «diseño propio» (lienzo completo con sangrado). */
export const LOGO_ZONE = { w: 30, h: 10 } as const;
export const ART_ZONE: Rect = { x: 0, y: 0, w: CANVAS.w, h: CANVAS.h };
export type RenderOptions = { qrValue: string; sample?: boolean };

// ---------- Medición de texto (estimación común a navegador y PDF, conservadora) ----------
function charEm(c: string, family: FontFamily): number {
  if (family === "mono") return 0.6;
  let w: number;
  if (/[il.,:;'!|ijtf\s]/.test(c)) w = 0.28; else if (c === "r") w = 0.34; else if (/[mwMW]/.test(c)) w = 0.86;
  else if (/[A-ZÁÉÍÓÚÑÜ]/.test(c)) w = 0.69; else if (/\d/.test(c)) w = 0.56; else if (/[a-záéíóúñü]/.test(c)) w = 0.54; else w = 0.6;
  return family === "serif" ? w * 0.92 : w;
}
export const textWidth = (text: string, size: number, family: FontFamily, bold: boolean) =>
  [...text].reduce((a, c) => a + charEm(c, family), 0) * size * (bold ? 1.08 : 1) * 1.03;

/** Ajusta el tamaño hasta caber en `maxW`; si aun así no cabe, recorta con «…» y lo informa. */
export function fitText(text: string, maxW: number, size: number, min: number, family: FontFamily, bold: boolean, field: string, issues: RenderIssue[]) {
  let s = size;
  while (s > min && textWidth(text, s, family, bold) > maxW) s *= 0.95;
  let out = text;
  if (textWidth(out, s, family, bold) > maxW) {
    issues.push({ code: "overflow", field });
    while (out.length > 1 && textWidth(out + "…", s, family, bold) > maxW) out = out.slice(0, -1);
    out = out.trimEnd() + "…";
  }
  return { text: out, size: s };
}

// ---------- Plantillas (composición) ----------
type Box = { x: number; y: number; w: number };
type Composition = { decor: Shape[]; box: Box; align?: CardSideDesign["alignment"]; bar?: boolean; nfcFill?: string; nfcLabel?: boolean; nfcPlate?: boolean; inset?: number; badge?: { cx: number; cy: number; r: number }; nameBoost?: number };
const R = (x: number, y: number, w: number, h: number, fill: string, op?: number): Shape => ({ t: "rect", x, y, w, h, fill, op });
const C = (cx: number, cy: number, r: number, fill: string, op?: number): Shape => ({ t: "circle", cx, cy, r, fill, op });
const P = (d: string, fill: string, op?: number): Shape => ({ t: "path", d, fill, op });
const L = (d: string, stroke: string, sw: number, op?: number): Shape => ({ t: "path", d, stroke, sw, op });
const FRONT: Box = { x: SAFE.x0, y: SAFE.y0 + 2, w: 58 };

const LAYOUTS: Record<string, (s: CardSideDesign, back: boolean) => Composition> = {
  // Existentes (editor privado y C2a): misma intención que CardPreview.
  "side-stripe": s => ({ decor: [R(0, 0, 13, H, s.primary)], box: { x: 18, y: SAFE.y0 + 2, w: 54 } }),
  minimal: () => ({ decor: [], box: FRONT }),
  diagonal: s => ({ decor: [P(`M${W * 0.5} ${H}L${W} ${H * 0.18}V${H}Z`, s.primary)], box: FRONT }),
  "bottom-band": s => ({ decor: [R(0, H - 12.7, W, 12.7, s.primary)], box: FRONT }),
  club: s => ({ decor: [P(`M${W * 0.58} 0H${W}V${H}H${W * 0.72}Z`, s.primary)], box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 48 } }),
  promo: s => ({ decor: [C(W * 0.85, H * 0.2, W * 0.16, s.secondary)], box: FRONT }),
  "photo-split": s => ({ decor: s.photoUrl ? [{ t: "image", x: W * 0.58, y: 0, w: W * 0.42, h: H, src: s.photoUrl, clip: "rect" }] : [R(W * 0.58, 0, W * 0.42, H, s.primary, 0.25)], box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 44 } }),
  // C2b · Corporativa
  "top-band": s => ({ decor: [R(0, 0, W, 15, s.primary)], box: { x: SAFE.x0, y: 21, w: 60 }, nfcFill: s.background }),
  frame: s => ({ decor: [{ t: "rect", x: 7, y: 7, w: W - 14, h: H - 14, stroke: s.primary, sw: 0.6, r: 1.5 }], box: { x: 11, y: 12, w: 54 }, inset: 2.5 }),
  // Minimalista
  "minimal-line": s => ({ decor: [R(W / 2 - 14, 33.5, 28, 0.35, s.primary)], box: { x: SAFE.x0, y: 15, w: SAFE.x1 - SAFE.x0 }, align: "center", bar: false }),
  "corner-dot": s => ({ decor: [C(W - 13, H - 13, 4.2, s.primary)], box: FRONT }),
  // Premium
  "gold-border": s => ({ decor: [{ t: "rect", x: 6.5, y: 6.5, w: W - 13, h: H - 13, stroke: s.secondary, sw: 0.45, r: 1 }, { t: "rect", x: 8, y: 8, w: W - 16, h: H - 16, stroke: s.secondary, sw: 0.2, r: 0.8 }], box: { x: 11, y: 14, w: W - 22 }, align: "center", bar: false, inset: 4 }),
  monogram: s => ({ decor: [{ t: "text", x: W - 9, y: H - 9, text: initials(s.name || s.company).slice(0, 1) || "S", size: 38, bold: true, family: s.fontFamily ?? "serif", fill: s.primary, anchor: "end", op: 0.9 }], box: { x: SAFE.x0 + 1, y: SAFE.y0 + 2, w: 50 } }),
  noir: s => ({ decor: [P(`M${W * 0.52} ${H}L${W} ${H * 0.3}V${H * 0.36}L${W * 0.56} ${H}Z`, s.primary), P(`M${W * 0.6} ${H}L${W} ${H * 0.44}V${H * 0.47}L${W * 0.62} ${H}Z`, s.primary, 0.6)], box: FRONT }),
  // Tecnológica
  grid: s => ({ decor: dots(s.primary), box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 50 } }),
  circuit: s => ({ decor: [L(`M${W} 14H76V24H64M${W} 30H72V40H60M${W} 46H80`, s.primary, 0.5), C(64, 24, 1.2, s.primary), C(60, 40, 1.2, s.primary), C(80, 46, 1.2, s.primary)], box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 52 } }),
  split: s => ({ decor: [R(W * 0.64, 0, W * 0.36, H, s.primary)], box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 50 }, nfcFill: s.background }),
  // Creativa
  waves: s => ({ decor: [P(`M0 42C18 35 34 50 54 43S82 35 ${W} 40V${H}H0Z`, s.secondary, 0.55), P(`M0 47C20 41 38 54 58 48S84 42 ${W} 46V${H}H0Z`, s.primary)], box: FRONT }),
  blocks: s => ({ decor: [R(64, 0, W - 64, 22, s.primary), R(74, 22, W - 74, 16, s.secondary), R(64, 38, 10, H - 38, s.primary, 0.7)], box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 52 }, nfcFill: s.background, nfcLabel: false }),
  circles: s => ({ decor: [C(82, 6, 17, s.primary), C(72, 54, 10, s.secondary, 0.85), C(89, 40, 6, s.primary, 0.5)], box: { x: SAFE.x0, y: SAFE.y0 + 2, w: 54 }, nfcFill: s.background, nfcLabel: false }),
  // Marca personal
  badge: () => ({ decor: [], box: { x: 32, y: SAFE.y0 + 5, w: 52 }, badge: { cx: 18.5, cy: 23, r: 9 } }),
  signature: s => ({ decor: [R(W / 2 - 18, 35.5, 36, 0.4, s.primary)], box: { x: SAFE.x0, y: 15, w: SAFE.x1 - SAFE.x0 }, align: "center", bar: false, nameBoost: 1.12 }),
  portrait: () => ({ decor: [], box: { x: SAFE.x0, y: SAFE.y0 + 4, w: 50 }, badge: { cx: 73, cy: 24, r: 11.5 } }),
  // C2b.2 · Diseño propio: la gráfica del cliente cubre el lienzo; QR y NFC los dibuja SmartNFC sobre una base blanca.
  custom: s => ({ decor: s.artUrl ? [{ t: "image", ...ART_ZONE, src: s.artUrl, clip: "rect", ...(s.artFit ? { place: coverPlace(ART_ZONE, s.artFit), ref: s.artFit.ref } : {}) }] : [], box: FRONT, bar: false, nfcFill: "#0f172a", nfcLabel: false, nfcPlate: true }),
};
/** Plantillas con zona de fotografía (insignia o retrato). */
export const PHOTO_LAYOUTS = ["badge", "portrait", "photo-split"];
/** Plantillas de las que el dibujador conoce una composición propia (el resto se dibuja sin decoración). */
export const KNOWN_LAYOUTS = Object.keys(LAYOUTS);

function dots(fill: string): Shape[] {
  const out: Shape[] = [];
  for (let x = 62; x < W; x += 4) for (let y = 3; y < H; y += 4) out.push(C(x, y, 0.38, fill, 0.55));
  return out;
}
export function initials(text: string): string {
  return text.trim().split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join("");
}
const baseLayout = (layout: string) => layout.replace(/-back$/, "");

/** Formas de una cara. Lee el diseño tal como está guardado (los campos nuevos son opcionales). */
export function layoutCard(side: CardSideDesign, opts: RenderOptions): { shapes: Shape[]; issues: RenderIssue[]; zones: { qr?: Rect; nfc?: Rect; logo?: Rect; photo?: Rect } } {
  const zones: { qr?: Rect; nfc?: Rect; logo?: Rect; photo?: Rect } = {};
  const issues: RenderIssue[] = [];
  const back = side.layout.endsWith("-back");
  const comp = (LAYOUTS[baseLayout(side.layout)] ?? (() => ({ decor: [], box: FRONT })))(side, back);
  const family: FontFamily = side.fontFamily ?? "sans";
  const shapes: Shape[] = [R(0, 0, W, H, side.background), ...comp.decor];
  const qr = side.qrVisible ? Math.max(18, Math.min(28, side.qrSizeMm || 22)) : 0;
  const inset = comp.inset ?? 0; // marcos: QR y NFC quedan dentro del marco
  const qrBox = qr ? { x: SAFE.x1 - inset - qr, y: SAFE.y1 - inset - qr - (opts.sample ? 2.6 : 0), size: qr } : null;

  // Insignia o retrato: foto (cuando exista) o iniciales.
  // Si el QR del reverso chocaría con la insignia/retrato, esa cara se dibuja sin ella (el QR manda).
  const badgeHitsQr = !!comp.badge && !!qrBox && comp.badge.cx + comp.badge.r > qrBox.x - 1 && comp.badge.cy + comp.badge.r > qrBox.y - 1;
  if (comp.badge && !badgeHitsQr) {
    const { cx, cy, r } = comp.badge;
    shapes.push(C(cx, cy, r, side.primary));
    const zone = { x: cx - r, y: cy - r, w: r * 2, h: r * 2 };
    zones.photo = zone;
    if (side.photoUrl) shapes.push({ t: "image", ...zone, src: side.photoUrl, clip: "circle", ...(side.photoFit ? { place: coverPlace(zone, side.photoFit), ref: side.photoFit.ref } : {}) });
    else shapes.push({ t: "text", x: cx, y: cy + r * 0.26, text: initials(side.name || side.company) || "S", size: r * 0.78, bold: true, family, fill: side.background, anchor: "middle" });
  }

  const align = comp.align ?? side.alignment;
  // Mismo bloque de texto en ambas caras (respeta la decoración); en el reverso los textos quedan arriba y el QR abajo.
  const box: Box = comp.box;
  const maxW = Math.min(box.w, SAFE.x1 - box.x);
  const ax = align === "center" ? box.x + maxW / 2 : align === "right" ? box.x + maxW : box.x;
  const anchor = align === "center" ? "middle" : align === "right" ? "end" : "start";
  let y = box.y;
  if (side.logoUrl && side.logoFit) {
    // C2b.2 · Logo con encuadre: zona fija por plantilla (dentro del bloque de texto y del margen de seguridad).
    const zw = Math.min(LOGO_ZONE.w, maxW), zone = { x: align === "center" ? ax - zw / 2 : align === "right" ? ax - zw : ax, y, w: zw, h: LOGO_ZONE.h };
    zones.logo = zone;
    shapes.push({ t: "image", ...zone, src: side.logoUrl, clip: "rect", fit: "contain", place: containPlace(zone, side.logoFit), ref: side.logoFit.ref }); y += LOGO_ZONE.h + 1.5;
  } else if (side.logoUrl) { shapes.push({ t: "image", x: align === "center" ? ax - 14 : align === "right" ? ax - 28 : ax, y, w: 28, h: 8, src: side.logoUrl, clip: "rect", fit: "contain" }); y += 10; }
  else if (comp.bar !== false) { shapes.push(R(align === "center" ? ax - 4.5 : align === "right" ? ax - 9 : ax, y, 9, 0.8, side.secondary)); y += 4.2; }
  const nameText = side.name || side.company;
  if (nameText) {
    const n = fitText(nameText, maxW, 5.4 * (side.nameScale ?? 1) * (comp.nameBoost ?? 1), 3.2, family, true, "name", issues);
    y += n.size * 0.78; shapes.push({ t: "text", x: ax, y, text: n.text, size: n.size, bold: true, family, fill: side.text, anchor }); y += n.size * 0.32;
  }
  const sub = [side.position, side.name ? side.company : ""].filter(Boolean).join(" · ");
  if (sub) { const s = fitText(sub, maxW, 2.5, 2, family, false, "position", issues); y += 3.4; shapes.push({ t: "text", x: ax, y, text: s.text, size: s.size, bold: false, family, fill: side.muted, anchor }); }
  if (side.tagline && !back) { const s = fitText(side.tagline, maxW, 2.3, 1.9, family, false, "tagline", issues); y += 4.4; shapes.push({ t: "text", x: ax, y, text: s.text, size: s.size, bold: false, family, fill: side.text, anchor }); }
  // Datos de contacto (editor privado): hasta 3 líneas al pie del bloque.
  const contacts = [side.phone, side.email, side.website, side.instagram, side.address].filter(Boolean).slice(0, 3);
  contacts.forEach((c, i) => { const s = fitText(c, qrBox ? qrBox.x - box.x - 2 : maxW, 2, 1.7, family, false, "contact", issues); shapes.push({ t: "text", x: box.x, y: SAFE.y1 - 1 - (contacts.length - 1 - i) * 2.9, text: s.text, size: s.size, bold: false, family, fill: side.muted, anchor: "start" }); });

  if (qrBox) zones.qr = { x: qrBox.x - 1, y: qrBox.y - 1, w: qrBox.size + 2, h: qrBox.size + 2 + (opts.sample ? 2.6 : 0) };
  if (qrBox) shapes.push({ t: "qr", x: qrBox.x, y: qrBox.y, size: qrBox.size, value: opts.qrValue, sample: !!opts.sample });
  if (side.nfcVisible) {
    // Símbolo NFC (tres arcos) completamente dentro del margen de seguridad; el rótulo a su izquierda.
    const fill = comp.nfcFill ?? side.text, cx = SAFE.x1 - 4 - inset - (comp.nfcPlate ? 1.5 : 0), cy = SAFE.y0 + 2.6 + inset + (comp.nfcPlate ? 1 : 0);
    zones.nfc = { x: cx - 2, y: cy - 4.6, w: 7, h: 9.2 };
    if (comp.nfcPlate) shapes.push({ t: "rect", ...zones.nfc, r: 1.6, fill: "#ffffff" });
    shapes.push(nfcSymbol(cx, cy, 1, fill));
    if (side.nfcText && comp.nfcLabel !== false) { const s = fitText(side.nfcText, 26, 1.9, 1.6, family, true, "nfc", issues); shapes.push({ t: "text", x: cx - 1.6, y: cy + 0.7, text: s.text, size: s.size, bold: true, family, fill, anchor: "end" }); }
  }
  return { shapes, issues, zones };
}

/** Símbolo NFC (tres arcos) centrado en cx/cy; `k` escala (1 = tarjeta). */
export const nfcSymbol = (cx: number, cy: number, k: number, fill: string): Shape =>
  L([1.3, 2.4, 3.5].map(r => r * k).map(r => `M${num(cx)} ${num(cy - r)}a${num(r)} ${num(r)} 0 0 1 0 ${num(2 * r)}`).join(""), fill, 0.42 * k);

// ---------- SVG ----------
const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const num = (n: number) => +n.toFixed(3);
const HEX = /^#[0-9a-fA-F]{6}$/;
const col = (c: string | undefined) => (c && HEX.test(c) ? c : "#000000");
const opa = (op?: number) => (op !== undefined && op < 1 ? ` fill-opacity="${op}" stroke-opacity="${op}"` : "");
/** Solo imágenes locales o en memoria del navegador (sin servicios externos). */
const safeSrc = (src: string, remote: boolean) => /^(data:image\/(png|jpeg|webp);base64,|\/(?!\/)|blob:)/.test(src) || (remote && /^https:\/\//.test(src));

export function shapesToSvg(shapes: Shape[], idPrefix = "c", remoteImages = false): string {
  let defs = "", body = "", n = 0;
  for (const s of shapes) {
    if (s.t === "rect") body += `<rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}"${s.r ? ` rx="${s.r}"` : ""} fill="${s.fill ? col(s.fill) : "none"}"${s.stroke ? ` stroke="${col(s.stroke)}" stroke-width="${s.sw ?? 0.3}"` : ""}${opa(s.op)}/>`;
    else if (s.t === "path") body += `<path d="${s.d}" fill="${s.fill ? col(s.fill) : "none"}"${s.stroke ? ` stroke="${col(s.stroke)}" stroke-width="${s.sw ?? 0.3}" stroke-linecap="round"` : ""}${opa(s.op)}/>`;
    else if (s.t === "circle") body += `<circle cx="${num(s.cx)}" cy="${num(s.cy)}" r="${num(s.r)}" fill="${col(s.fill)}"${opa(s.op)}/>`;
    else if (s.t === "text") body += `<text x="${num(s.x)}" y="${num(s.y)}" font-size="${num(s.size)}" font-family="${FONT_STACK[s.family]}" font-weight="${s.bold ? 700 : 400}" text-anchor="${s.anchor}" fill="${col(s.fill)}"${opa(s.op)}>${esc(s.text)}</text>`;
    else if (s.t === "qr") {
      const q = qrSvg(s.value, 2), k = s.size / q.size;
      body += `<rect x="${num(s.x - 1)}" y="${num(s.y - 1)}" width="${num(s.size + 2)}" height="${num(s.size + 2 + (s.sample ? 2.6 : 0))}" rx="1.2" fill="#ffffff"/><path transform="translate(${num(s.x)} ${num(s.y)}) scale(${num(k)})" d="${q.path}" fill="#0F172A"/>`;
      if (s.sample) body += `<text x="${num(s.x + s.size / 2)}" y="${num(s.y + s.size + 1.9)}" font-size="1.7" font-family="${FONT_STACK.sans}" font-weight="700" text-anchor="middle" fill="#DC2626">QR DE MUESTRA</text>`;
    } else if (s.t === "image" && s.place && safeSrc(s.src, remoteImages)) {
      // Encuadre exacto (mismo rectángulo que el PDF y el PNG): sin deformar, recortado a su zona.
      const id = `${idPrefix}${n++}`, p = s.place;
      defs += `<clipPath id="${id}">${s.clip === "circle" ? `<circle cx="${num(s.x + s.w / 2)}" cy="${num(s.y + s.h / 2)}" r="${num(s.w / 2)}"/>` : `<rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}"/>`}</clipPath>`;
      body += `<image href="${esc(s.src)}" x="${num(p.x)}" y="${num(p.y)}" width="${num(p.w)}" height="${num(p.h)}" preserveAspectRatio="none" clip-path="url(#${id})"/>`;
    } else if (s.t === "image" && safeSrc(s.src, remoteImages)) {
      const id = `${idPrefix}${n++}`;
      defs += `<clipPath id="${id}">${s.clip === "circle" ? `<circle cx="${num(s.x + s.w / 2)}" cy="${num(s.y + s.h / 2)}" r="${num(s.w / 2)}"/>` : `<rect x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}"/>`}</clipPath>`;
      body += `<image href="${esc(s.src)}" x="${num(s.x)}" y="${num(s.y)}" width="${num(s.w)}" height="${num(s.h)}" preserveAspectRatio="${s.fit === "contain" ? "xMinYMid meet" : "xMidYMid slice"}" clip-path="url(#${id})"/>`;
    }
  }
  return (defs ? `<defs>${defs}</defs>` : "") + body;
}

/** Guías de diseño: corte (rojo), seguridad (verde) y zonas reservadas por SmartNFC (naranja). */
export function svgGuides(format: PhysicalFormat, reserved: (Rect | undefined)[], sw = 0.25): string {
  const sf = safeOf(format), dash = `${num(sw * 4)} ${num(sw * 4)}`;
  return `<rect x="${format.bleed}" y="${format.bleed}" width="${format.trimW}" height="${format.trimH}" fill="none" stroke="#ef4444" stroke-width="${sw}" stroke-dasharray="${dash}"/><rect x="${sf.x0}" y="${sf.y0}" width="${num(sf.x1 - sf.x0)}" height="${num(sf.y1 - sf.y0)}" fill="none" stroke="#10b981" stroke-width="${sw}" stroke-dasharray="${dash}"/>`
    + reserved.filter(Boolean).map(z => `<rect x="${num(z!.x)}" y="${num(z!.y)}" width="${num(z!.w)}" height="${num(z!.h)}" fill="#f59e0b" fill-opacity="0.12" stroke="#f59e0b" stroke-width="${num(sw * 1.2)}" stroke-dasharray="${num(sw * 4.8)} ${num(sw * 3.2)}"/>`).join("");
}
/** Documento SVG de cualquier formato: «bleed» (archivo, mm reales) o «trim» (vista previa del área de corte). */
export function svgDocument(shapes: Shape[], format: PhysicalFormat, opts: { view?: "bleed" | "trim"; guides?: string; title?: string; idPrefix?: string; remoteImages?: boolean }): string {
  const c = canvasOf(format), trim = opts.view === "trim";
  const vb = trim ? `${format.bleed} ${format.bleed} ${format.trimW} ${format.trimH}` : `0 0 ${c.w} ${c.h}`;
  const size = trim ? "" : ` width="${c.w}mm" height="${num(c.h)}mm"`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}"${size} role="img"${opts.title ? ` aria-label="${esc(opts.title)}"` : ""}>${shapesToSvg(shapes, opts.idPrefix, opts.remoteImages)}${opts.guides ?? ""}</svg>`;
}

/**
 * SVG de una cara. `view: "bleed"` (archivo): lienzo completo con sangrado, en milímetros reales.
 * `view: "trim"` (vista previa): solo el área de corte. `guides` dibuja corte y margen de seguridad.
 */
/** `remoteImages`: solo el editor privado (imágenes ya subidas por la empresa); Studio público no las admite. */
export function renderCardSvg(side: CardSideDesign, opts: RenderOptions & { view?: "bleed" | "trim"; guides?: boolean; title?: string; idPrefix?: string; remoteImages?: boolean }): string {
  const { shapes, zones } = layoutCard(side, opts);
  // C2b.2 · Zonas reservadas por SmartNFC (QR y NFC) solo en el diseño propio.
  const guides = opts.guides ? svgGuides(CR80_FORMAT, side.layout.startsWith("custom") ? [zones.qr, zones.nfc] : []) : "";
  return svgDocument(shapes, CR80_FORMAT, { ...opts, guides });
}
