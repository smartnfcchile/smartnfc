// C2a/C2b · SmartNFC Studio público: diseño de tarjeta para visitantes sin cuenta.
// Capa pura, sin sesión, empresa ni base de datos. Usa el catálogo de Studio (studio-templates.ts), el dibujador común
// (render.ts) y la validación de impresión del editor privado. El diseño vive en el carrito del navegador.
// - La plantilla es una opción confirmada del carrito (`plantilla`), validada por el servidor; el precio no cambia.
// - Colores, tipografía, tamaño y alineación son detalle del diseño (como los textos): viajan con la cotización.
// - QR y NFC los controla SmartNFC: la vista previa usa un QR de muestra, nunca el código definitivo.
// - Imágenes: aún sin carga pública. Ver StudioImageRef para la próxima entrega.
import type { CardSideDesign } from "./templates";
import { contrastRatio, validatePrint, type PrintFinding } from "./validation";
import { layoutCard, type FontFamily } from "./render";
import { STUDIO_TEMPLATES, getStudioTemplate, type StudioColorKey, type StudioTemplate } from "./studio-templates";
import { COLOR_HEX } from "../personas/answers";

/** Productos del carrito que se diseñan en Studio. Cada producto guarda su propio diseño. */
export const STUDIO_PRODUCTS = ["CARD"] as const;
export type StudioProductId = (typeof STUDIO_PRODUCTS)[number];
export const isStudioProduct = (id: unknown): id is StudioProductId => (STUDIO_PRODUCTS as readonly unknown[]).includes(id);

export const STUDIO_TEXT_FIELDS = [
  { key: "name", label: "Nombre", placeholder: "Nombre Apellido", max: 40 },
  { key: "position", label: "Cargo", placeholder: "Cargo o profesión", max: 40 },
  { key: "company", label: "Empresa", placeholder: "Empresa (opcional)", max: 40 },
] as const;
export type StudioTextKey = (typeof STUDIO_TEXT_FIELDS)[number]["key"];
export type StudioAlign = CardSideDesign["alignment"];
export type StudioStyle = { background?: string; accent?: string; text?: string; font?: FontFamily; nameScale?: number; align?: StudioAlign };
export type StudioDesign = Record<StudioTextKey, string> & { style?: StudioStyle };

/**
 * Preparación para logos y fotografías (próxima entrega, sin servicios nuevos): la vista previa usa una copia reducida
 * en el navegador (`preview`, data URL de pocos cientos de KB); el ORIGINAL de producción se guarda recién al crear la
 * orden y el PDF lo recibe del servidor (render-pdf.ts, `images`). Nunca se mezclan ambas.
 */
export type StudioImageRef = { preview: string; originalKey?: string; widthPx: number; heightPx: number };

export const STUDIO_DEFAULT_TEMPLATE = "oscuro";
export const STUDIO_EMPTY_DESIGN: StudioDesign = { name: "", position: "", company: "" };
export const FONT_LABELS: Record<FontFamily, string> = { sans: "Sans", serif: "Serif", mono: "Mono" };
export const ALIGN_LABELS: Record<StudioAlign, string> = { left: "Izquierda", center: "Centro", right: "Derecha" };
export const NAME_SCALE = { min: 0.8, max: 1.25, step: 0.05 } as const;
export const PRESET_COLORS = ["#ffffff", "#0f172a", ...Object.values(COLOR_HEX).map(c => c.toLowerCase()), "#19d3e8", "#c9a227"];
const HEX = /^#[0-9a-f]{6}$/;

export const normalizeHex = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  const s = v.trim().toLowerCase().replace(/^#?([0-9a-f])([0-9a-f])([0-9a-f])$/, "#$1$1$2$2$3$3").replace(/^([0-9a-f]{6})$/, "#$1");
  return HEX.test(s) ? s : null;
};
export const isStudioTemplateId = (v: unknown): v is string => !!getStudioTemplate(v);

/** Limpia un texto del diseño: sin controles ni marcado, espacios simples y largo máximo. */
export function cleanStudioText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f<>{}]/g, "").replace(/\s+/g, " ").trimStart().slice(0, max);
}

function sanitizeStyle(raw: unknown): StudioStyle | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>, out: StudioStyle = {};
  for (const k of ["background", "accent", "text"] as const) { const h = normalizeHex(r[k]); if (h) out[k] = h; }
  if (r.font === "sans" || r.font === "serif" || r.font === "mono") out.font = r.font;
  if (typeof r.nameScale === "number" && Number.isFinite(r.nameScale)) out.nameScale = Math.round(Math.min(NAME_SCALE.max, Math.max(NAME_SCALE.min, r.nameScale)) * 100) / 100;
  if (r.align === "left" || r.align === "center" || r.align === "right") out.align = r.align;
  return Object.keys(out).length ? out : undefined;
}

/** Valida un diseño leído del navegador (compatible con C2a: solo textos). Null si está vacío. */
export function sanitizeStudioDesign(raw: unknown): StudioDesign | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out: StudioDesign = { ...STUDIO_EMPTY_DESIGN };
  for (const f of STUDIO_TEXT_FIELDS) out[f.key] = cleanStudioText(r[f.key], f.max).trim();
  const style = sanitizeStyle(r.style);
  if (style) out.style = style;
  return STUDIO_TEXT_FIELDS.some(f => out[f.key]) || style ? out : null;
}

/** Plantilla y acento desde las opciones del carrito (C2b `plantilla`, o estilo/color de C1/C2a). */
export function choiceFromOptions(options: Record<string, string> | undefined): { plantilla: string; legacyAccent?: string } {
  if (isStudioTemplateId(options?.plantilla)) return { plantilla: options!.plantilla };
  const estilo = options?.estilo, color = options?.color as keyof typeof COLOR_HEX | undefined;
  return { plantilla: isStudioTemplateId(estilo) ? estilo! : STUDIO_DEFAULT_TEMPLATE, ...(color && COLOR_HEX[color] ? { legacyAccent: COLOR_HEX[color].toLowerCase() } : {}) };
}

function mix(a: string, b: string, t: number) {
  const p = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return "#" + x.map((v, i) => Math.round(v * (1 - t) + y[i] * t).toString(16).padStart(2, "0")).join("");
}

export function templateOf(id: string): StudioTemplate { return getStudioTemplate(id) ?? getStudioTemplate(STUDIO_DEFAULT_TEMPLATE)!; }
export const canEdit = (tpl: StudioTemplate, key: StudioColorKey) => tpl.editable.includes(key);

/** Colores efectivos de la plantilla con lo que el visitante cambió (solo lo que la plantilla permite). */
export function effectiveColors(tpl: StudioTemplate, style: StudioStyle = {}) {
  const [bg0, primary0, secondary0, text0, muted0] = tpl.colors.map(c => c.toLowerCase());
  const background = (canEdit(tpl, "background") && style.background) || bg0;
  const text = (canEdit(tpl, "text") && style.text) || text0;
  const accent = (canEdit(tpl, "accent") && style.accent) || (tpl.accentOn === "primary" ? primary0 : secondary0);
  const muted = style.text || style.background ? mix(text, background, 0.35) : muted0;
  return { background, text, muted, accent, primary: tpl.accentOn === "primary" ? accent : primary0, secondary: tpl.accentOn === "secondary" ? accent : secondary0 };
}

/** Frente y reverso (CardSideDesign) con la plantilla, colores, tipografía y textos del visitante. */
export function studioSides(plantilla: string, design: StudioDesign): { front: CardSideDesign; back: CardSideDesign } {
  const tpl = templateOf(plantilla);
  const style = design.style ?? {};
  const c = effectiveColors(tpl, style);
  const side = (back: boolean): CardSideDesign => ({
    schemaVersion: 1, layout: back ? `${tpl.layout}-back` : tpl.layout,
    background: c.background, primary: c.primary, secondary: c.secondary, text: c.text, muted: c.muted,
    name: design.name.trim() || STUDIO_TEXT_FIELDS[0].placeholder, position: design.position.trim(), company: design.company.trim(),
    tagline: "", phone: "", email: "", website: "", instagram: "", address: "", logoUrl: "", photoUrl: "",
    qrSizeMm: 22, qrVisible: back, nfcVisible: !back, nfcText: "Acerca tu teléfono",
    alignment: tpl.fixedAlign ? tpl.align : (style.align ?? (back ? "center" : tpl.align)),
    fontFamily: style.font ?? tpl.font, nameScale: style.nameScale ?? 1,
  });
  return { front: side(false), back: side(true) };
}

/** Observaciones de impresión y legibilidad (contraste, recortes de texto, acento indistinguible). */
export function studioFindings(plantilla: string, design: StudioDesign): PrintFinding[] {
  const { front, back } = studioSides(plantilla, design);
  const out = validatePrint(front, back).filter(f => f.level !== "RECOMMENDATION" && f.message !== "Añade un nombre o empresa en el anverso.");
  if (!design.name.trim() && !design.company.trim()) out.push({ level: "WARNING", message: "Escribe el nombre o la empresa que irá impreso." });
  const issues = [...layoutCard(front, { qrValue: "-" }).issues, ...layoutCard(back, { qrValue: "-" }).issues];
  if (issues.some(i => i.field === "name")) out.push({ level: "WARNING", message: "El nombre es demasiado largo para el ancho de la tarjeta: se recortaría. Acórtalo o reduce su tamaño." });
  if (issues.some(i => i.field === "position")) out.push({ level: "WARNING", message: "Cargo y empresa no caben en una línea: se recortarían. Acórtalos." });
  if (contrastRatio(front.muted, front.background) < 3) out.push({ level: "WARNING", message: "El cargo y la empresa quedarían poco legibles: aumenta el contraste entre texto y fondo." });
  const accent = templateOf(plantilla).accentOn === "primary" ? front.primary : front.secondary;
  if (contrastRatio(accent, front.background) < 1.3) out.push({ level: "WARNING", message: "El color de acento casi no se distingue del fondo." });
  return out.filter((f, i, a) => a.findIndex(x => x.message === f.message) === i);
}

/** Detalle de estilo para el carrito y la cotización (solo lo que el visitante cambió). */
export function studioStyleSummary(design: StudioDesign | null | undefined): string {
  const s = design?.style;
  if (!s) return "";
  const parts: string[] = [];
  if (s.background) parts.push(`fondo ${s.background}`);
  if (s.accent) parts.push(`acento ${s.accent}`);
  if (s.text) parts.push(`texto ${s.text}`);
  if (s.font) parts.push(`tipografía ${FONT_LABELS[s.font]}`);
  if (s.nameScale && s.nameScale !== 1) parts.push(`nombre al ${Math.round(s.nameScale * 100)} %`);
  if (s.align) parts.push(`alineación ${ALIGN_LABELS[s.align].toLowerCase()}`);
  return parts.join(", ");
}

/** Opciones de plantilla para la validación del servidor y sus etiquetas legibles. */
export const STUDIO_TEMPLATE_OPTIONS = STUDIO_TEMPLATES.map(x => ({ value: x.id, label: x.name }));
