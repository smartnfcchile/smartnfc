// L1/L2/L2.1 · Studio Local: soportes de acrílico SmartNFC Local (Mini, Standard, XL) sobre el MISMO dibujador común de
// las tarjetas (formas en milímetros → vista previa SVG, archivo SVG y PDF). Módulo puro: navegador y servidor.
// L2.1: 21 plantillas (7 objetivos × estilos premium, minimalista y moderno), orientación vertical u horizontal,
// tipografía y tamaño del título, iconos vectoriales y jerarquía llamado → QR → NFC. Las medidas industriales NO están
// confirmadas por el fabricante: cada formato declara qué es provisional y Studio lo muestra. Sin precios ni compra (L3).
import {
  canvasOf, containPlace, coverPlace, fitText, nfcSymbol, svgDocument, svgGuides,
  type FontFamily, type ImageFit, type PhysicalFormat, type Rect, type RenderIssue, type Shape,
} from "../physical-card/render";

// ---------- Formatos ----------
export type LocalSupportId = "LOCAL_MINI" | "LOCAL_STANDARD" | "LOCAL_XL";
export type LocalOrientation = "vertical" | "horizontal";
export const LOCAL_SUPPORT_IDS: readonly LocalSupportId[] = ["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"];
/** Lo que falta confirmar con el fabricante (se muestra en Studio y en los archivos). */
export const LOCAL_PROVISIONAL = [
  "Área imprimible: se asume la medida comercial del soporte (10 × 15, 15 × 20 y 20 × 30 cm)",
  "Orientación vertical u horizontal: disponibilidad por confirmar",
  "Sangrado de 3 mm y margen de seguridad de 5 mm",
  "Posición y tamaño del chip NFC (zona naranja)",
  "Tamaño del QR",
  "Método de impresión, capa de blanco y perfil de color",
] as const;
export type LocalFormat = PhysicalFormat & { supportId: LocalSupportId; label: string; sizeLabel: string; orientation: LocalOrientation };
const F = (supportId: LocalSupportId, label: string, w: number, h: number): LocalFormat => ({
  id: supportId, supportId, label, name: `Soporte ${label}`, sizeLabel: `${w / 10} × ${h / 10} cm`, trimW: w, trimH: h, bleed: 3, safe: 5, provisional: LOCAL_PROVISIONAL, orientation: "vertical",
});
/** Formatos en orientación vertical (la medida comercial). */
export const LOCAL_FORMATS: Record<LocalSupportId, LocalFormat> = {
  LOCAL_MINI: F("LOCAL_MINI", "Mini", 100, 150),
  LOCAL_STANDARD: F("LOCAL_STANDARD", "Standard", 150, 200),
  LOCAL_XL: F("LOCAL_XL", "XL", 200, 300),
};
/** Formato orientado: en horizontal se intercambian ancho y alto (provisional). */
export function localFormatOf(support: LocalSupportId, orientation: LocalOrientation = "vertical"): LocalFormat {
  const f = LOCAL_FORMATS[support];
  if (orientation !== "horizontal") return f;
  return { ...f, id: `${f.id}_H`, trimW: f.trimH, trimH: f.trimW, sizeLabel: `${f.trimH / 10} × ${f.trimW / 10} cm`, orientation };
}
export const isLocalSupportId = (v: unknown): v is LocalSupportId => typeof v === "string" && (LOCAL_SUPPORT_IDS as readonly string[]).includes(v);

// ---------- Plantillas: objetivo × estilo ----------
export type LocalObjective = "resenas" | "carta" | "redes" | "club" | "promocion" | "contacto" | "propio";
export type LocalStyle = "premium" | "minimal" | "moderno";
export type LocalTemplateId = `${LocalObjective}-${LocalStyle}`;
export type LocalColors = { background: string; accent: string; text: string };
export type LocalTemplate = {
  id: LocalTemplateId; objective: LocalObjective; style: LocalStyle; name: string; styleName: string; description: string;
  font: FontFamily; colors: LocalColors; title: string; subtitle: string; cta: string; photo?: boolean; lines?: boolean; custom?: boolean;
};
export const LOCAL_STYLES: readonly { id: LocalStyle; name: string; font: FontFamily }[] = [
  { id: "premium", name: "Premium", font: "serif" },
  { id: "minimal", name: "Minimalista", font: "sans" },
  { id: "moderno", name: "Moderno", font: "sans" },
];
type Pal = [background: string, accent: string, text: string];
export type LocalObjectiveDef = { id: LocalObjective; name: string; description: string; title: string; subtitle: string; cta: string; photo?: boolean; lines?: boolean; custom?: boolean; palettes: Record<LocalStyle, Pal> };
const MONO: Pal = ["#ffffff", "#0f172a", "#0f172a"];
export const LOCAL_OBJECTIVES: readonly LocalObjectiveDef[] = [
  { id: "resenas", name: "Reseñas", description: "Pide calificaciones a tus clientes.", title: "¿Te gustó tu visita?", subtitle: "Déjanos tu reseña", cta: "Escanea y califícanos",
    palettes: { premium: ["#0f172a", "#d4af37", "#ffffff"], minimal: ["#ffffff", "#f59e0b", "#111827"], moderno: ["#fff7e6", "#ea580c", "#1c1917"] } },
  { id: "carta", name: "Carta digital", description: "Tu menú siempre actualizado.", title: "Nuestra carta", subtitle: "Platos, bebidas y precios", cta: "Escanea y mira la carta",
    palettes: { premium: ["#1c1917", "#c8a96a", "#fbf7ef"], minimal: ["#fbf7ef", "#9a3412", "#1c1917"], moderno: ["#fef2f2", "#b91c1c", "#1f2937"] } },
  { id: "redes", name: "Redes sociales", description: "Suma seguidores desde el local.", title: "Síguenos", subtitle: "Novedades y promociones", cta: "Escanea y síguenos",
    palettes: { premium: ["#111827", "#f472b6", "#ffffff"], minimal: ["#ffffff", "#db2777", "#111827"], moderno: ["#fdf2f8", "#7c3aed", "#1f2937"] } },
  { id: "club", name: "Club de clientes", description: "Registra clientes frecuentes.", title: "Únete a nuestro club", subtitle: "Beneficios para clientes frecuentes", cta: "Escanea y únete",
    palettes: { premium: ["#052e2b", "#c9a227", "#f8fafc"], minimal: ["#f0fdf4", "#059669", "#064e3b"], moderno: ["#ecfdf5", "#0d9488", "#0f172a"] } },
  { id: "promocion", name: "Promociones", description: "Destaca una oferta con foto.", title: "Promoción del mes", subtitle: "Consulta condiciones", cta: "Escanea y aprovecha", photo: true,
    palettes: { premium: ["#1f1300", "#f59e0b", "#fffbeb"], minimal: ["#ffffff", "#dc2626", "#111827"], moderno: ["#7c2d12", "#fb923c", "#ffffff"] } },
  { id: "contacto", name: "Contacto", description: "WhatsApp, horario y dirección.", title: "Conversemos", subtitle: "Escríbenos o visítanos", cta: "Escanea y escríbenos", lines: true,
    palettes: { premium: ["#0b1f3a", "#c9a227", "#ffffff"], minimal: ["#ffffff", "#1d4ed8", "#0f172a"], moderno: ["#eff6ff", "#2563eb", "#0f172a"] } },
  { id: "propio", name: "Diseño propio", description: "Sube tu gráfica completa y elige cómo se presentan el QR y el NFC.", title: "", subtitle: "", cta: "", custom: true,
    palettes: { premium: MONO, minimal: MONO, moderno: MONO } },
];
export const LOCAL_TEMPLATES: readonly LocalTemplate[] = LOCAL_OBJECTIVES.flatMap(o => LOCAL_STYLES.map(s => ({
  id: `${o.id}-${s.id}` as LocalTemplateId, objective: o.id, style: s.id, name: `${o.name} · ${s.name}`, styleName: s.name, description: o.description,
  font: s.font, colors: { background: o.palettes[s.id][0], accent: o.palettes[s.id][1], text: o.palettes[s.id][2] },
  title: o.title, subtitle: o.subtitle, cta: o.cta, ...(o.photo ? { photo: true } : {}), ...(o.lines ? { lines: true } : {}), ...(o.custom ? { custom: true } : {}),
})));
export const LOCAL_DEFAULT_TEMPLATE: LocalTemplateId = "resenas-premium";
export const localTemplateOf = (id: string) => LOCAL_TEMPLATES.find(t => t.id === id) ?? LOCAL_TEMPLATES[0];
export const isLocalTemplateId = (v: unknown): v is LocalTemplateId => LOCAL_TEMPLATES.some(t => t.id === v);
/** Borradores L2 guardaban solo el objetivo («resenas»): se conservan con el estilo moderno. */
const legacyTemplate = (v: unknown): LocalTemplateId | undefined => (LOCAL_OBJECTIVES.some(o => o.id === v) ? (`${v}-moderno` as LocalTemplateId) : undefined);

// ---------- Diseño ----------
export type LocalImageSlot = "logo" | "photo" | "art";
export type LocalPlacedImage = { id: string; w: number; h: number; scale: number; x: number; y: number };
export type LocalTitleSize = "s" | "m" | "l";
export const LOCAL_TITLE_SIZES: readonly { id: LocalTitleSize; name: string; scale: number }[] = [
  { id: "s", name: "Pequeño", scale: 0.82 }, { id: "m", name: "Mediano", scale: 1 }, { id: "l", name: "Grande", scale: 1.18 },
];
export const LOCAL_FONTS: readonly { id: FontFamily; name: string }[] = [
  { id: "sans", name: "Moderna" }, { id: "serif", name: "Clásica" }, { id: "mono", name: "Técnica" },
];
/** Jerarquía del panel de acción. NFC primero por defecto: SmartNFC vende tecnología NFC; el QR es la alternativa. */
export type LocalEmphasis = "nfc" | "balanced" | "qr";
export const LOCAL_EMPHASIS: readonly { id: LocalEmphasis; name: string }[] = [
  { id: "nfc", name: "NFC principal" }, { id: "balanced", name: "Equilibrada" }, { id: "qr", name: "QR principal" },
];
export const LOCAL_NFC_HEADLINE = "ACERCA TU CELULAR AQUÍ";
/** Texto de apoyo junto al celular (estilo minimalista). Sin promesas de velocidad. */
const NFC_BENEFIT: Record<string, [string, string]> = {
  resenas: ["Califícanos", "desde tu celular"], carta: ["Mira la carta", "en tu celular"], redes: ["Síguenos", "desde tu celular"],
  club: ["Únete al club", "desde tu celular"], promocion: ["Revisa la promoción", "en tu celular"], contacto: ["Escríbenos", "desde tu celular"], propio: ["Abre el enlace", "en tu celular"],
};
export const LOCAL_QR_SECONDARY = "O escanea el QR";
/** QR mínimo (mm) en cualquier distribución, con su margen libre dentro de la placa blanca. */
export const LOCAL_QR_MIN_MM = 20;
export type LocalDesign = {
  business?: string; title?: string; subtitle?: string; cta?: string; lines?: string[];
  colors?: Partial<LocalColors>; images?: Partial<Record<LocalImageSlot, LocalPlacedImage>>;
  font?: FontFamily; titleSize?: LocalTitleSize; emphasis?: LocalEmphasis;
};
export type LocalDraft = { support: LocalSupportId; plantilla: LocalTemplateId; orientation?: LocalOrientation; design: LocalDesign };
export const LOCAL_TEXT_LIMITS = { business: 40, title: 40, subtitle: 60, cta: 40, line: 40 } as const;
export const LOCAL_IMAGE_SCALE: Record<LocalImageSlot, { min: number; max: number }> = { logo: { min: 0.3, max: 1 }, photo: { min: 1, max: 3 }, art: { min: 1, max: 3 } };
export const LOCAL_IMAGE_LABELS: Record<LocalImageSlot, string> = { logo: "Logo", photo: "Foto de la promoción", art: "Gráfica completa" };
export const LOCAL_SLOT_KIND: Record<LocalImageSlot, "logo" | "photo" | "art"> = { logo: "logo", photo: "photo", art: "art" };
export const LOCAL_DRAFT_KEY = "smartnfc:studio-local:draft:v1";
export const LOCAL_EMPTY: LocalDraft = { support: "LOCAL_MINI", plantilla: LOCAL_DEFAULT_TEMPLATE, orientation: "vertical", design: {} };
export const LOCAL_NFC_LABEL = "o acerca tu celular";

const HEX = /^#[0-9a-f]{6}$/;
const clean = (raw: unknown, max: number) => (typeof raw === "string" ? raw.replace(/[\u0000-\u001f\u007f<>{}]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const ID = /^[a-z0-9]{6,40}$/i;
const num = (v: unknown, min: number, max: number, d: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : d);
function cleanImage(raw: unknown, slot: LocalImageSlot): LocalPlacedImage | undefined {
  const r = raw as Partial<LocalPlacedImage> | null;
  if (!r || typeof r !== "object" || typeof r.id !== "string" || !ID.test(r.id)) return undefined;
  const w = num(r.w, 1, 20000, 0), h = num(r.h, 1, 20000, 0);
  if (!w || !h) return undefined;
  const s = LOCAL_IMAGE_SCALE[slot];
  return { id: r.id, w: Math.round(w), h: Math.round(h), scale: num(r.scale, s.min, s.max, 1), x: num(r.x, -1, 1, 0), y: num(r.y, -1, 1, 0) };
}
/** Normaliza un borrador guardado (nunca confía en lo almacenado). Acepta borradores L2 (sin estilo ni orientación). */
export function sanitizeLocalDraft(raw: unknown): LocalDraft {
  const r = (raw ?? {}) as Partial<LocalDraft> & { design?: Record<string, unknown> };
  const d = (r.design ?? {}) as Record<string, unknown>;
  const colors: Partial<LocalColors> = {};
  for (const k of ["background", "accent", "text"] as const) { const v = (d.colors as Record<string, unknown> | undefined)?.[k]; if (typeof v === "string" && HEX.test(v)) colors[k] = v; }
  const images: Partial<Record<LocalImageSlot, LocalPlacedImage>> = {};
  for (const k of ["logo", "photo", "art"] as const) { const v = cleanImage((d.images as Record<string, unknown> | undefined)?.[k], k); if (v) images[k] = v; }
  const design: LocalDesign = {};
  for (const k of ["business", "title", "subtitle", "cta"] as const) if (typeof d[k] === "string") design[k] = clean(d[k], LOCAL_TEXT_LIMITS[k]);
  if (Array.isArray(d.lines)) design.lines = d.lines.slice(0, 3).map(l => clean(l, LOCAL_TEXT_LIMITS.line));
  if (Object.keys(colors).length) design.colors = colors;
  if (Object.keys(images).length) design.images = images;
  if (LOCAL_FONTS.some(f => f.id === d.font)) design.font = d.font as FontFamily;
  if (LOCAL_TITLE_SIZES.some(s => s.id === d.titleSize)) design.titleSize = d.titleSize as LocalTitleSize;
  if (d.emphasis === "balanced" || d.emphasis === "qr") design.emphasis = d.emphasis;
  return {
    support: isLocalSupportId(r.support) ? r.support : "LOCAL_MINI",
    plantilla: isLocalTemplateId(r.plantilla) ? r.plantilla : legacyTemplate(r.plantilla) ?? LOCAL_DEFAULT_TEMPLATE,
    orientation: r.orientation === "horizontal" ? "horizontal" : "vertical",
    design,
  };
}
export const localImageIds = (d: LocalDesign | null | undefined) => Object.values(d?.images ?? {}).map(i => i!.id);
export const effectiveLocalColors = (t: LocalTemplate, d: LocalDesign): LocalColors => ({ ...t.colors, ...d.colors });
/** Texto del campo: lo escrito (aunque esté vacío a propósito) o el de la plantilla. */
const textOf = (d: LocalDesign, t: LocalTemplate, k: "title" | "subtitle" | "cta") => d[k] ?? t[k];
/** Luminancia relativa (WCAG) de un color #rrggbb. */
export function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** Razón de contraste WCAG entre dos luminancias. */
export const contrastRatio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
/** Bajo este contraste el logo se pierde contra el fondo (advertencia, no bloqueo). */
export const LOGO_MIN_CONTRAST = 1.6;
/** Tinta legible sobre un color: blanco o casi negro. */
export function inkOn(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.4 ? "#0f172a" : "#ffffff";
}

// ---------- Iconos vectoriales (caja de 24; solo comandos absolutos M, L, Q, C y Z, para escalarlos) ----------
type IconDef = { d: string; mode: "fill" | "stroke" };
const ICONS = {
  star: { d: "M12 2L14.9 8.6L22 9.3L16.6 14L18.2 21L12 17.3L5.8 21L7.4 14L2 9.3L9.1 8.6Z", mode: "fill" },
  fork: { d: "M5 3L5 8Q5 10.5 7 10.5Q9 10.5 9 8L9 3M7 3L7 21M17 21L17 3Q13 5 13 12L17 12", mode: "stroke" },
  heart: { d: "M12 21C5 15 2 12 2 8C2 5 4.5 3 7 3C9 3 11 4.5 12 6C13 4.5 15 3 17 3C19.5 3 22 5 22 8C22 12 19 15 12 21Z", mode: "fill" },
  gift: { d: "M4 10L20 10L20 21L4 21ZM3 7L21 7L21 10L3 10ZM12 7L12 21M12 7Q8 2 6 4Q5 6 12 7M12 7Q16 2 18 4Q19 6 12 7", mode: "stroke" },
  percent: { d: "M6 18L18 6M7 4.5Q10 4.5 10 7.5Q10 10.5 7 10.5Q4 10.5 4 7.5Q4 4.5 7 4.5ZM17 13.5Q20 13.5 20 16.5Q20 19.5 17 19.5Q14 19.5 14 16.5Q14 13.5 17 13.5Z", mode: "stroke" },
  chat: { d: "M4 4L20 4Q21 4 21 5L21 15Q21 16 20 16L10 16L5 20L6 16L4 16Q3 16 3 15L3 5Q3 4 4 4Z", mode: "stroke" },
  clock: { d: "M12 3C17 3 21 7 21 12C21 17 17 21 12 21C7 21 3 17 3 12C3 7 7 3 12 3ZM12 7L12 12L15.5 14", mode: "stroke" },
  pin: { d: "M12 21C8 16 5 13 5 9.5C5 5.5 8 3 12 3C16 3 19 5.5 19 9.5C19 13 16 16 12 21ZM12 7Q14.5 7 14.5 9.5Q14.5 12 12 12Q9.5 12 9.5 9.5Q9.5 7 12 7Z", mode: "stroke" },
  camera: { d: "M5 7L8 7L9.5 5L14.5 5L16 7L19 7Q20 7 20 8L20 18Q20 19 19 19L5 19Q4 19 4 18L4 8Q4 7 5 7ZM12 9.5C14.2 9.5 15.5 11 15.5 13C15.5 15 14.2 16.5 12 16.5C9.8 16.5 8.5 15 8.5 13C8.5 11 9.8 9.5 12 9.5Z", mode: "stroke" },
} satisfies Record<string, IconDef>;
export type LocalIcon = keyof typeof ICONS;
const OBJECTIVE_ICON: Record<LocalObjective, LocalIcon | null> = { resenas: "star", carta: "fork", redes: "heart", club: "gift", promocion: "percent", contacto: "chat", propio: null };
const r3 = (n: number) => +n.toFixed(3);
/** Icono centrado en (cx, cy), de `size` mm de lado. */
export function icon(name: LocalIcon, cx: number, cy: number, size: number, color: string): Shape {
  const def: IconDef = ICONS[name], s = size / 24;
  let i = 0;
  const d = def.d.replace(/-?\d*\.?\d+/g, m => String(r3(i++ % 2 === 0 ? cx + (+m - 12) * s : cy + (+m - 12) * s)));
  return def.mode === "fill" ? { t: "path", d, fill: color } : { t: "path", d, stroke: color, sw: r3(1.8 * s) };
}
const diamond = (cx: number, cy: number, r: number, fill: string): Shape => ({ t: "path", d: `M${r3(cx)} ${r3(cy - r)}L${r3(cx + r)} ${r3(cy)}L${r3(cx)} ${r3(cy + r)}L${r3(cx - r)} ${r3(cy)}Z`, fill });
/** Celular con ondas NFC (trazo), centrado en (cx, cy) y de `size` mm de lado. */
export function phoneNfc(cx: number, cy: number, size: number, color: string): Shape[] {
  const s = size / 24, P = (x: number, y: number) => `${r3(cx + (x - 12) * s)} ${r3(cy + (y - 12) * s)}`;
  const sw = r3(1.6 * s);
  const body = `M${P(5.6, 3)}L${P(11.4, 3)}Q${P(13, 3)} ${P(13, 4.6)}L${P(13, 19.4)}Q${P(13, 21)} ${P(11.4, 21)}L${P(5.6, 21)}Q${P(4, 21)} ${P(4, 19.4)}L${P(4, 4.6)}Q${P(4, 3)} ${P(5.6, 3)}Z`;
  const out: Shape[] = [{ t: "path", d: body, stroke: color, sw }, { t: "path", d: `M${P(7.3, 18.3)}L${P(9.7, 18.3)}`, stroke: color, sw }];
  const [ox, oy, a0, a1] = [14.5, 9, -1.05, 0.75];
  for (const r of [3.2, 5.8, 8.4]) {
    const p0 = P(ox + r * Math.cos(a0), oy + r * Math.sin(a0)), p1 = P(ox + r * Math.cos(a1), oy + r * Math.sin(a1));
    out.push({ t: "path", d: `M${p0}A${r3(r * s)} ${r3(r * s)} 0 0 1 ${p1}`, stroke: color, sw });
  }
  return out;
}
/** Marcas de esquina que señalan la zona física de acercamiento. */
const corners = (r: Rect, inset: number, len: number, stroke: string, sw: number): Shape[] => {
  const [x0, y0, x1, y1] = [r.x + inset, r.y + inset, r.x + r.w - inset, r.y + r.h - inset].map(r3);
  return [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]].map(([x, y, dx, dy]) =>
    ({ t: "path", d: `M${x} ${r3(y + dy * len)}L${x} ${y}L${r3(x + dx * len)} ${y}`, stroke, sw }) as Shape);
};
/** Circunferencia (solo trazo). */
const ring = (cx: number, cy: number, r: number, stroke: string, sw: number): Shape =>
  ({ t: "path", d: `M${r3(cx - r)} ${r3(cy)}A${r3(r)} ${r3(r)} 0 1 0 ${r3(cx + r)} ${r3(cy)}A${r3(r)} ${r3(r)} 0 1 0 ${r3(cx - r)} ${r3(cy)}Z`, stroke, sw });

// ---------- Composición ----------
// Coordenadas base: vertical 100 × 150 y horizontal 150 × 100 (el Mini, en mm), escaladas al formato real: posiciones
// por eje y tamaños (textos, QR, iconos) por el factor menor, así el diseño se mantiene proporcionado en los tres tamaños.
export type LocalZones = { qr?: Rect; nfc?: Rect; logo?: Rect; photo?: Rect; art?: Rect };
export type LocalLayout = { shapes: Shape[]; issues: RenderIssue[]; zones: LocalZones; format: LocalFormat };

type LayoutOpts = { qrValue: string; sample?: boolean; urls?: Record<string, string> };
/** Compone el soporte; el bloque de textos se centra en el espacio libre sobre (o junto a) el panel del QR. */
export function layoutLocal(draft: LocalDraft, opts: LayoutOpts): LocalLayout {
  // NFC principal vertical (L2.3): celular grande (+12 %) si hay espacio; si no, el del estándar; si no, fila compacta.
  const nfcV = (draft.design.emphasis ?? "nfc") === "nfc" && draft.orientation !== "horizontal";
  const t = localTemplateOf(draft.plantilla);
  // Diseño propio: fila compacta, para tapar lo menos posible la gráfica del cliente.
  const variants: NfcVariant[] = !nfcV ? ["std"] : t.custom ? ["compact"] : ["big", "std", "compact"];
  let first = composeLocal(draft, opts, 0, variants[0]), v = variants[0];
  for (const next of variants.slice(1)) { if (first.free >= 0) break; v = next; first = composeLocal(draft, opts, 0, v); }
  if (t.custom || t.photo || first.free <= 0.5) return first.layout;
  return composeLocal(draft, opts, first.free / 2, v).layout;
}

type NfcVariant = "big" | "std" | "compact";
function composeLocal(draft: LocalDraft, opts: LayoutOpts, shift: number, variant: NfcVariant): { layout: LocalLayout; free: number } {
  const format = localFormatOf(draft.support, draft.orientation);
  const H = format.orientation === "horizontal";
  const t = localTemplateOf(draft.plantilla), d = draft.design, c = effectiveLocalColors(t, d), st = t.style;
  const font: FontFamily = d.font ?? t.font;
  const cv = canvasOf(format);
  const sx = format.trimW / (H ? 150 : 100), sy = format.trimH / (H ? 100 : 150), k = Math.min(sx, sy);
  const X = (u: number) => format.bleed + u * sx, Y = (u: number) => format.bleed + u * sy, z = (n: number) => n * k;
  const T = (u: number) => Y(u + shift); // columna de textos (desplazada para centrarla)
  let used = 0;
  const issues: RenderIssue[] = [], zones: LocalZones = {};
  const src = (img: LocalPlacedImage) => opts.urls?.[img.id] ?? `idb:${img.id}`;
  const shapes: Shape[] = [{ t: "rect", x: 0, y: 0, w: cv.w, h: cv.h, fill: c.background }];
  const onAccent = inkOn(c.accent);

  // Panel de acción (llamado → QR → NFC): abajo en vertical, columna derecha en horizontal. Medidas provisionales.
  const pcx = X(H ? 117 : 50);
  const qrSize = z(H ? 40 : t.photo ? 34 : t.lines ? 36 : 42);
  const nfcW = z(H ? 44 : 50), nfcH = z(H ? 12 : 13);
  const nfcZone: Rect = { x: pcx - nfcW / 2, y: Y(H ? 84 : 141) - nfcH, w: nfcW, h: nfcH };
  const qrY = nfcZone.y - z(5) - qrSize;
  const ctaY = qrY - z(5.5);
  const panelW = z(H ? 46 : 80);
  // Distribuciones NFC principal y equilibrada: zona de acercamiento (= zona NFC reservada) + QR secundario de lectura asegurada.
  const emphasis: LocalEmphasis = d.emphasis ?? "nfc";
  type Act = { target: Rect; qr: { x: number; y: number; size: number }; head: { lines: string[]; x: number; y: number; size: number; w: number }; qrLabel: { lines: string[]; x: number; y: number; size: number; anchor: "start" | "middle" }; top: number };
  let act: Act | undefined;
  const sample = opts.sample ? 2.6 : 0;
  // NFC principal (estándar L2.3): llamado grande + celular integrado (sin recuadro) + QR secundario con su texto.
  type NF = { hx: number; hy: [number, number]; hs: number; ha: "start" | "middle"; hw: number; ix: number; iy: number; is: number; qx: number; qy: number; q: number;
    lx: number; ly: number; la: "start" | "middle" | "end"; lw: number; labels: [string, string]; top: number; sep?: number; benefit?: { x: number; w: number } };
  let nf: NF | undefined;
  if (emphasis === "nfc") {
    const q = z(LOCAL_QR_MIN_MM), left = st === "minimal";
    if (!H) {
      const qy = Y(140) - q - sample, qx = left ? X(90) - q : pcx + z(2);
      const lx = left ? X(10) : pcx - z(3), la = left ? "start" as const : "end" as const, lw = left ? qx - z(4) - X(10) : pcx - z(3) - X(10);
      const base = { qx, qy, q, lx, ly: qy + q * 0.42, la, lw, labels: [LOCAL_QR_SECONDARY, "con la cámara"] as [string, string], sep: left ? qy - z(3) : undefined };
      if (variant !== "compact") {
        const is = z(variant === "big" ? 38 : 34), iy = qy - z(3) - is / 2, ix = left ? X(10) + z(23) : pcx;
        const hs = left ? 9 : 8.6, y2 = iy - is / 2 - z(3.5), y1 = y2 - z(hs * 1.2);
        nf = { ...base, hx: left ? X(10) : pcx, hy: [y1, y2], hs, ha: left ? "start" : "middle", hw: z(80), ix, iy, is, top: y1 - z(hs) - z(2), benefit: left ? { x: X(10) + z(47), w: X(90) - X(10) - z(47) } : undefined };
      } else {
        const is = z(30), iy = qy - z(4) - is / 2, ix = (left ? X(10) : pcx - z(40)) + is / 2;
        nf = { ...base, hx: ix + is / 2 + z(4), hy: [iy - z(1), iy + z(6.4)], hs: 6.4, ha: "start", hw: z(48), ix, iy, is, top: iy - is / 2 - z(3) };
      }
    } else {
      const qx = X(124), qy = Y(40), is = z(36), ix = X(91);
      nf = { hx: ix, hy: [Y(22), Y(31)], hs: 7.6, ha: "middle", hw: z(56), ix, iy: Y(61), is, qx, qy, q, lx: qx + q / 2, ly: qy + q + sample + z(5.5), la: "middle", lw: z(24), labels: ["O escanea", "el QR"], top: 0 };
    }
  }
  if (emphasis === "balanced") {
    if (!H) {
      const target = { x: pcx - z(43), y: Y(141) - z(40), w: z(40), h: z(40) }, q = z(34), qx = pcx + z(23) - q / 2, qy = target.y + z(2);
      act = { target, qr: { x: qx, y: qy, size: q }, head: { lines: ["ACERCA TU", "CELULAR AQUÍ"], x: target.x + target.w / 2, y: target.y - z(8.4), size: 4.2, w: z(42) },
        qrLabel: { lines: [LOCAL_QR_SECONDARY], x: qx + q / 2, y: target.y - z(3.4), size: 3.6, anchor: "middle" }, top: target.y - z(15) };
    } else {
      const target = { x: pcx - z(22), y: Y(24), w: z(44), h: z(26) }, q = z(28), qx = pcx - q / 2, qy = target.y + target.h + z(8);
      act = { target, qr: { x: qx, y: qy, size: q }, head: { lines: ["ACERCA TU", "CELULAR AQUÍ"], x: pcx, y: Y(20), size: 4.2, w: z(46) },
        qrLabel: { lines: [LOCAL_QR_SECONDARY], x: pcx, y: qy - z(3.6), size: 3.4, anchor: "middle" }, top: 0 };
    }
  }
  const blockTop = act ? act.top - z(2) : ctaY - z(9);
  const g = nf && !H ? 0.9 : 1; // NFC principal vertical: identidad algo más compacta

  // Columna de textos: centrada (premium, moderno vertical) o alineada a la izquierda (minimalista, moderno horizontal).
  const col = H ? (nf ? { x0: X(10), x1: X(58), top: 12, limit: Y(90) } : { x0: X(12), x1: X(86), top: 12, limit: Y(88) })
    : { x0: X(10), x1: X(90), top: 10, limit: nf ? nf.top : act ? act.top - z(3) : ctaY - z(10) };
  const centered = !(st === "minimal" || (H && st === "moderno"));
  const ax = centered ? (col.x0 + col.x1) / 2 : col.x0, maxW = col.x1 - col.x0;
  type TextOpts = { op?: number; x?: number; w?: number; anchor?: "start" | "middle" | "end"; family?: FontFamily };
  const text = (s: string, y: number, size: number, bold: boolean, fill: string, field: string, o: TextOpts = {}) => {
    if (!s) return;
    const fam = o.family ?? font, f = fitText(s, o.w ?? maxW, z(size), z(size) * 0.6, fam, bold, field, issues);
    shapes.push({ t: "text", x: o.x ?? ax, y, text: f.text, size: f.size, bold, family: fam, fill, anchor: o.anchor ?? (centered ? "middle" : "start"), ...(o.op ? { op: o.op } : {}) });
  };
  /** Fila de elementos (estrellas, iconos, sellos) alineada como los textos. */
  const row = (n: number, gap: number, y: number, draw: (x: number, i: number) => Shape | Shape[]) => {
    const first = centered ? ax - ((n - 1) * z(gap)) / 2 : ax + z(3.5);
    for (let i = 0; i < n; i++) { const s = draw(first + i * z(gap), i); shapes.push(...(Array.isArray(s) ? s : [s])); }
  };

  // ----- Fondo y decoración por estilo -----
  if (!t.custom) {
    if (st === "moderno") {
      shapes.push(H ? { t: "circle", cx: X(6), cy: Y(98), r: z(24), fill: c.accent, op: 0.12 } : { t: "circle", cx: X(96), cy: Y(6), r: z(28), fill: c.accent, op: 0.16 });
      if (nf) shapes.push(H ? { t: "circle", cx: X(156), cy: Y(-4), r: z(22), fill: c.accent, op: 0.08 } : { t: "circle", cx: X(4), cy: Y(146), r: z(26), fill: c.accent, op: 0.08 });
      else shapes.push(H ? { t: "rect", x: X(92), y: 0, w: cv.w - X(92), h: cv.h, fill: c.accent } : { t: "rect", x: 0, y: blockTop, w: cv.w, h: cv.h - blockTop, fill: c.accent });
    }
    if (st === "premium") {
      const frame = (i: number, sw: number): Shape => ({ t: "rect", x: X(i), y: Y(i), w: format.trimW - 2 * i * sx, h: format.trimH - 2 * i * sy, stroke: c.accent, sw: z(sw), r: z(1) });
      shapes.push(frame(6, 0.5), frame(7.5, 0.2));
      const [W, Hh] = H ? [150, 100] : [100, 150];
      for (const [x, y] of [[6, 6], [W - 6, 6], [6, Hh - 6], [W - 6, Hh - 6]]) shapes.push(diamond(X(x), Y(y), z(1.6), c.accent));
      if (H) shapes.push({ t: "rect", x: X(nf ? 61 : 90), y: Y(16), w: z(0.25), h: Y(84) - Y(16), fill: c.accent, op: 0.6 });
    }
  }

  // ----- Contenido -----
  if (t.custom) {
    const art = d.images?.art;
    zones.art = { x: 0, y: 0, w: cv.w, h: cv.h };
    if (art) shapes.push({ t: "image", ...zones.art, src: src(art), clip: "rect", place: coverPlace(zones.art, art as ImageFit), ref: art.id });
  } else {
    let u = col.top;
    if (t.photo) {
      const ph = H ? 40 : 36;
      zones.photo = { x: 0, y: 0, w: H ? X(nf ? 60 : 88) : cv.w, h: Y(ph) };
      const p = d.images?.photo;
      if (p) shapes.push({ t: "image", ...zones.photo, src: src(p), clip: "rect", place: coverPlace(zones.photo, p as ImageFit), ref: p.id });
      else shapes.push({ t: "rect", ...zones.photo, fill: c.accent, op: 0.35 }, icon("camera", zones.photo.w / 2, zones.photo.h / 2, z(14), c.background));
      const bx = X(H ? (nf ? 52 : 80) : 84), by = Y(ph), br = z(H ? 8 : 10);
      shapes.push({ t: "circle", cx: bx, cy: by, r: br, fill: c.accent }, icon("percent", bx, by, br * 1.1, onAccent));
      u = ph + (H ? 6 : 5);
    }
    const logo = d.images?.logo, ic = OBJECTIVE_ICON[t.objective];
    if (logo) {
      const lh = t.photo ? 10 : 12, lw = z(H ? 44 : 60);
      zones.logo = { x: centered ? ax - lw / 2 : ax, y: T(u), w: lw, h: lh * sy };
      shapes.push({ t: "image", ...zones.logo, src: src(logo), clip: "rect", fit: "contain", place: containPlace(zones.logo, logo as ImageFit), ref: logo.id });
      u += g * (lh);
    } else if (ic && !t.photo) {
      const icx = centered ? ax : ax + z(5), icy = T(u + 5);
      if (st === "moderno") shapes.push({ t: "circle", cx: icx, cy: icy, r: z(5.5), fill: c.accent }, icon(ic, icx, icy, z(6.5), onAccent));
      else shapes.push(icon(ic, icx, icy, z(st === "premium" ? 9 : 7.5), c.accent));
      u += g * (11);
    }
    const business = d.business ?? "";
    if (business) {
      u += g * (logo ? 5 : 7);
      text(st === "premium" ? business.toLocaleUpperCase("es") : business, T(u), logo ? 4 : st === "premium" ? 4.4 : 5.2, true, st === "premium" ? c.accent : c.text, "business", { op: logo ? 0.85 : undefined });
    }
    if (!t.photo) {
      if (st === "premium") { // ornamento: línea · rombo · línea
        u += g * (5);
        const oy = T(u), w = z(14);
        shapes.push({ t: "rect", x: ax - w - z(2.5), y: oy - z(0.15), w, h: z(0.3), fill: c.accent }, { t: "rect", x: ax + z(2.5), y: oy - z(0.15), w, h: z(0.3), fill: c.accent }, diamond(ax, oy, z(1.4), c.accent));
      }
      if (t.objective === "resenas") { u += g * (7); const y = T(u); row(5, 9, y, x => icon("star", x, y, z(7), c.accent)); u += g * (3); }
      if (t.objective === "redes") { u += g * (7); const y = T(u); row(3, 11, y, (x, i) => icon((["camera", "heart", "chat"] as const)[i], x, y, z(7), c.accent)); u += g * (3); }
      if (t.objective === "club") { u += g * (7); const y = T(u); row(5, 8.5, y, (x, i) => (i < 3 ? [{ t: "circle", cx: x, cy: y, r: z(2.8), fill: c.accent }, icon("star", x, y, z(3.4), onAccent)] : ring(x, y, z(2.8), c.accent, z(0.45)))); u += g * (3); }
    }
    const title = textOf(d, t, "title"), subtitle = textOf(d, t, "subtitle");
    const ts = LOCAL_TITLE_SIZES.find(s => s.id === (d.titleSize ?? "m"))!.scale;
    if (st === "minimal" && title && !t.photo) { u += g * (4); shapes.push({ t: "rect", x: ax, y: T(u), w: z(12), h: z(0.9), fill: c.accent }); u -= g === 1 ? 1 : 0; }
    if (title) {
      const size = (t.photo ? 7 : 8.4) * ts, probe: RenderIssue[] = [];
      u += g * ((t.photo ? 8 : 9) * ts);
      const fit = fitText(title, maxW, z(size), z(size) * 0.6, font, true, "title", probe);
      const spaces = [...title.matchAll(/ /g)].map(m => m.index!);
      if (nf && spaces.length && (probe.length || fit.size < z(size) * 0.85)) { // NFC principal: título largo en dos líneas
        const cut = spaces.reduce((a, b) => (Math.abs(b - title.length / 2) < Math.abs(a - title.length / 2) ? b : a));
        text(title.slice(0, cut), T(u), size, true, c.text, "title"); u += g * (size * 1.1); text(title.slice(cut + 1), T(u), size, true, c.text, "title");
      } else text(title, T(u), size, true, c.text, "title");
    }
    if (subtitle) { u += g * (t.photo ? 6 : 6.5); text(subtitle, T(u), 4, false, c.text, "subtitle", { op: 0.8 }); }
    if (t.lines) {
      const lineIcons: LocalIcon[] = ["chat", "clock", "pin"];
      const lx = centered ? col.x0 + z(8) : col.x0;
      (d.lines ?? []).forEach((l, i) => {
        if (!l) return;
        u += g * (5.6);
        shapes.push(icon(lineIcons[i] ?? "chat", lx + z(2), T(u) - z(1.2), z(3.6), c.accent));
        text(l, T(u), 3.6, false, c.text, "line", { x: lx + z(5.5), w: col.x1 - lx - z(5.5), anchor: "start" });
      });
    }
    // Choque con el panel del QR: el bloque de texto no cabe en el soporte.
    used = (col.limit - z(2) - T(u)) / sy;
    if (T(u) + z(2) > col.limit) issues.push({ code: "overflow", field: "layout" });
  }

  if (nf) { // ----- NFC principal (L2.3): llamado → celular con ondas integrado → QR alternativo -----
    const ink = t.custom ? "#0f172a" : c.text, acc = t.custom ? "#0f172a" : st === "moderno" || st === "minimal" ? c.accent : c.accent;
    if (t.custom) { // diseño propio: tarjeta blanca de SmartNFC sobre la gráfica del cliente
      const card = H ? { x: X(62), y: Y(10), w: X(147) - X(62), h: Y(90) - Y(10) } : { x: X(7), y: nf.top - z(1), w: X(93) - X(7), h: Y(144) - nf.top + z(1) };
      shapes.push({ t: "rect", ...card, r: z(st === "minimal" ? 2 : 5), fill: "#ffffff", ...(st === "premium" ? { stroke: "#0f172a", sw: z(0.35) } : {}) });
    }
    const left = st === "minimal" && !H;
    for (const [r, op] of left ? [[0.56, 0.08]] : [[0.6, 0.1], [0.42, 0.12]]) shapes.push({ t: "circle", cx: nf.ix, cy: nf.iy, r: nf.is * r, fill: acc, op });
    shapes.push(...phoneNfc(nf.ix, nf.iy, nf.is, acc));
    zones.nfc = { x: nf.ix - nf.is * 0.62, y: nf.iy - nf.is / 2 - z(1), w: nf.is * 1.24, h: nf.is + z(2) };
    // Llamado principal: dos líneas del mismo tamaño (el de la línea más larga que cabe).
    const hfam: FontFamily = st === "premium" ? "sans" : font;
    const hsize = fitText("CELULAR AQUÍ", nf.hw, z(nf.hs), z(nf.hs) * 0.6, hfam, true, "nfc", issues).size;
    ["ACERCA TU", "CELULAR AQUÍ"].forEach((l, i) => shapes.push({ t: "text", x: nf.hx, y: nf.hy[i], text: l, size: hsize, bold: true, family: hfam, fill: acc, anchor: nf.ha }));
    if (nf.benefit) {
      const [b1, b2] = NFC_BENEFIT[t.objective];
      text(b1, nf.iy - z(1), 3.8, true, ink, "nfc", { x: nf.benefit.x, w: nf.benefit.w, anchor: "start" });
      text(b2, nf.iy + z(4), 3.4, false, ink, "nfc", { x: nf.benefit.x, w: nf.benefit.w, anchor: "start", op: 0.8 });
    }
    if (nf.sep !== undefined) shapes.push({ t: "rect", x: X(10), y: nf.sep, w: X(90) - X(10), h: z(0.25), fill: ink, op: 0.15 });
    // QR alternativo: placa blanca con margen libre, ≥ 20 mm.
    const pad = z(1.6);
    shapes.push({ t: "rect", x: nf.qx - pad, y: nf.qy - pad, w: nf.q + 2 * pad, h: nf.q + 2 * pad + sample, r: z(1.2), fill: "#ffffff", stroke: st === "minimal" ? ink : acc, sw: z(0.25) });
    zones.qr = { x: nf.qx - 1, y: nf.qy - 1, w: nf.q + 2, h: nf.q + 2 + sample };
    shapes.push({ t: "qr", x: nf.qx, y: nf.qy, size: nf.q, value: opts.qrValue, sample: !!opts.sample });
    const two = H ? [3.6, 3.6] : [4.2, 3.4];
    text(nf.labels[0], nf.ly, two[0], true, ink, "cta", { x: nf.lx, w: nf.lw, anchor: nf.la, op: 0.95 });
    text(nf.labels[1], nf.ly + z(H ? 4.4 : 5), two[1], H, ink, "cta", { x: nf.lx, w: nf.lw, anchor: nf.la, op: H ? 0.95 : 0.75 });
    return { layout: { shapes, issues, zones, format }, free: used };
  }
  if (act) { // ----- Equilibrada: llamado NFC → zona de acercamiento; QR secundario -----
    const { target, qr, head, qrLabel } = act;
    const headInk = t.custom ? "#0f172a" : st === "premium" ? c.accent : st === "moderno" ? onAccent : c.text;
    if (t.custom) { // diseño propio: tarjeta blanca de SmartNFC sobre la gráfica del cliente
      const top = head.y - head.size * k * (head.lines.length + 0.4), x0 = Math.min(target.x, qr.x) - z(3), x1 = Math.max(target.x + target.w, qr.x + qr.size) + z(3);
      const y1 = Math.max(target.y + target.h, qr.y + qr.size + (opts.sample ? 2.6 : 0), qrLabel.y + z(1.5)) + z(3);
      shapes.push({ t: "rect", x: x0, y: top, w: x1 - x0, h: y1 - top, r: z(st === "minimal" ? 2 : 4), fill: "#ffffff", ...(st === "premium" ? { stroke: "#0f172a", sw: z(0.35) } : {}) });
    }
    head.lines.forEach((l, i) => text(l, head.y + (i - head.lines.length + 1) * head.size * k * 1.15, head.size, true, headInk, "nfc", { x: head.x, w: head.w, anchor: "middle" }));
    // Zona de acercamiento (zona NFC reservada; el chip va detrás): fondo, marcas de esquina y celular con ondas.
    const [tFill, tStroke, tInk] = t.custom ? ["#f1f5f9", undefined, "#0f172a"] : st === "premium" ? [undefined, c.accent, c.accent] : st === "minimal" ? [c.accent, undefined, onAccent] : ["#ffffff", undefined, c.accent];
    shapes.push({ t: "rect", ...target, r: z(st === "minimal" ? 2 : 4), ...(tFill ? { fill: tFill } : {}), ...(tStroke ? { stroke: tStroke, sw: z(0.45) } : {}) });
    shapes.push(...corners(target, z(2.2), z(4.5), tInk, z(0.6)));
    shapes.push(...phoneNfc(target.x + target.w / 2, target.y + target.h / 2, Math.min(target.w, target.h) * 0.66, tInk));
    zones.nfc = target;
    // QR secundario: placa blanca con margen libre, tamaño mínimo garantizado.
    const pad = z(2);
    shapes.push({ t: "rect", x: qr.x - pad, y: qr.y - pad, w: qr.size + 2 * pad, h: qr.size + 2 * pad + (opts.sample ? 2.6 : 0), r: z(1.5), fill: "#ffffff", ...(st === "premium" || (t.custom && st !== "minimal") ? { stroke: t.custom ? "#0f172a" : c.accent, sw: z(0.3) } : st === "minimal" ? { stroke: c.text, sw: z(0.3) } : {}) });
    zones.qr = { x: qr.x - 1, y: qr.y - 1, w: qr.size + 2, h: qr.size + 2 + (opts.sample ? 2.6 : 0) };
    shapes.push({ t: "qr", x: qr.x, y: qr.y, size: qr.size, value: opts.qrValue, sample: !!opts.sample });
    // Rótulo del QR: al costado (centrado en altura), debajo (hacia abajo, bajo la placa) o encima (hacia arriba).
    const lh = qrLabel.size * k * 1.2, below = qrLabel.anchor === "middle" && qrLabel.y > qr.y;
    const y0 = qrLabel.anchor === "start" ? qrLabel.y - ((qrLabel.lines.length - 1) * lh) / 2 + qrLabel.size * k * 0.35 : below ? qrLabel.y : qrLabel.y - (qrLabel.lines.length - 1) * lh;
    qrLabel.lines.forEach((l, i) => text(l, y0 + i * lh, qrLabel.size, false, headInk, "cta", { x: qrLabel.x, w: z(30), anchor: qrLabel.anchor, op: 0.9 }));
    return { layout: { shapes, issues, zones, format }, free: used };
  }

  // ----- QR principal: llamado → QR → NFC (distribución L2.1) -----
  const qrPlate: Rect = { x: pcx - qrSize / 2 - z(2.5), y: qrY - z(2.5), w: qrSize + z(5), h: qrSize + z(5) + (opts.sample ? 2.6 : 0) };
  const plate = (stroke?: string) => shapes.push({ t: "rect", ...qrPlate, r: z(st === "minimal" ? 1.2 : 2.5), fill: "#ffffff", ...(stroke ? { stroke, sw: z(0.35) } : {}) });
  const center: TextOpts = { x: pcx, w: panelW - z(4), anchor: "middle" };
  let nfcInk: string, nfcFill: string | undefined, nfcStroke: string | undefined;
  if (t.custom) { // diseño propio: SmartNFC presenta el QR y el NFC sobre la gráfica del cliente
    if (st === "moderno") {
      const top = ctaY - z(6), inset = z(H ? 1 : 8);
      shapes.push({ t: "rect", x: pcx - panelW / 2 + inset, y: top, w: panelW - 2 * inset, h: nfcZone.y + nfcZone.h + z(3) - top, r: z(4), fill: "#ffffff" });
      text("Escanea el QR", ctaY, 4, true, "#0f172a", "cta", center);
    } else {
      plate(st === "premium" ? "#0f172a" : undefined);
      nfcFill = "#ffffff"; nfcStroke = st === "premium" ? "#0f172a" : undefined;
    }
    nfcInk = "#0f172a";
  } else {
    text(textOf(d, t, "cta"), ctaY, 4.4, true, st === "premium" ? c.accent : st === "moderno" ? onAccent : c.text, "cta", { ...center, w: panelW });
    plate(st === "premium" ? c.accent : st === "minimal" ? c.text : undefined);
    if (st === "premium") { nfcStroke = c.accent; nfcInk = c.text; }
    else if (st === "minimal") { nfcFill = c.accent; nfcInk = onAccent; }
    else { nfcFill = "#ffffff"; nfcInk = "#0f172a"; }
  }
  zones.qr = { x: pcx - qrSize / 2 - 1, y: qrY - 1, w: qrSize + 2, h: qrSize + 2 + (opts.sample ? 2.6 : 0) };
  shapes.push({ t: "qr", x: pcx - qrSize / 2, y: qrY, size: qrSize, value: opts.qrValue, sample: !!opts.sample });
  // Zona NFC (provisional): píldora con símbolo y rótulo. El chip va detrás de esta zona.
  zones.nfc = nfcZone;
  if (nfcFill || nfcStroke) shapes.push({ t: "rect", ...nfcZone, r: nfcZone.h / 2, ...(nfcFill ? { fill: nfcFill } : {}), ...(nfcStroke ? { stroke: nfcStroke, sw: z(0.35) } : {}) });
  shapes.push(nfcSymbol(nfcZone.x + z(7), nfcZone.y + nfcZone.h / 2, z(1.4), nfcInk));
  text(LOCAL_NFC_LABEL, nfcZone.y + nfcZone.h / 2 + z(1.1), 3.2, true, nfcInk, "nfc", { x: nfcZone.x + z(13), w: nfcZone.w - z(16), anchor: "start" });
  return { layout: { shapes, issues, zones, format }, free: used };
}

export function renderLocalSvg(draft: LocalDraft, opts: { qrValue: string; sample?: boolean; urls?: Record<string, string>; view?: "bleed" | "trim"; guides?: boolean; title?: string; idPrefix?: string }): string {
  const l = layoutLocal(draft, opts);
  const guides = opts.guides ? svgGuides(l.format, [l.zones.qr, l.zones.nfc], 0.25 * (Math.min(l.format.trimW, l.format.trimH) / 100)) : "";
  return svgDocument(l.shapes, l.format, { view: opts.view, title: opts.title, idPrefix: opts.idPrefix, guides });
}

// ---------- Resolución efectiva (tamaño físico real del soporte, no CR80) ----------
/** Ancho impreso (mm) de cada imagen y su resolución efectiva (ppp), con el mismo encuadre que el archivo. */
export function localImageDpi(draft: LocalDraft): { slot: LocalImageSlot; printWidthMm: number; dpi: number }[] {
  const l = layoutLocal(draft, { qrValue: "-", sample: true });
  const out: { slot: LocalImageSlot; printWidthMm: number; dpi: number }[] = [];
  for (const [slot, img] of Object.entries(draft.design.images ?? {}) as [LocalImageSlot, LocalPlacedImage][]) {
    const s = l.shapes.find(x => x.t === "image" && x.ref === img.id && x.place);
    if (s && s.t === "image" && s.place) out.push({ slot, printWidthMm: s.place.w, dpi: Math.round(img.w / (s.place.w / 25.4)) });
  }
  return out;
}
/** Píxeles recomendados para una imagen que cubre todo el soporte a 300 ppp (con sangrado). */
export const artPixels = (f: LocalFormat) => { const c = canvasOf(f); return { w: Math.round((c.w / 25.4) * 300), h: Math.round((c.h / 25.4) * 300) }; };
