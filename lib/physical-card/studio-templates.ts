// C2b · Catálogo de plantillas de SmartNFC Studio (20, en 6 categorías). Cada plantilla es una composición del
// dibujador común (render.ts) + colores y tipografía por defecto. Los identificadores son solo letras (el carrito
// guarda opciones con /^[a-z]{1,20}$/) y el servidor los valida como opción `plantilla` (lib/cart/personalization.ts).
// Las cuatro primeras conservan los identificadores de los estilos aprobados en C1/C2a (oscuro, claro, diagonal, llamativo).
import type { FontFamily } from "./render";

export const STUDIO_CATEGORIES = {
  corporativa: "Corporativa", minimalista: "Minimalista", premium: "Premium",
  tecnologica: "Tecnológica", creativa: "Creativa", personal: "Marca personal",
} as const;
export type StudioCategory = keyof typeof STUDIO_CATEGORIES;
export type StudioColorKey = "background" | "accent" | "text";

export type StudioTemplate = {
  id: string; name: string; category: StudioCategory; layout: string;
  /** [fondo, principal, secundario, texto, texto secundario] */
  colors: [string, string, string, string, string];
  /** Qué color recibe el «acento» elegido por el visitante. */
  accentOn: "primary" | "secondary";
  font: FontFamily; align: "left" | "center" | "right";
  /** Colores que el visitante puede cambiar en esta plantilla. */
  editable: readonly StudioColorKey[];
  /** Si la composición fija la alineación. */
  fixedAlign?: boolean;
};

const ALL: readonly StudioColorKey[] = ["background", "accent", "text"];
const t = (id: string, name: string, category: StudioCategory, layout: string, colors: StudioTemplate["colors"], extra: Partial<StudioTemplate> = {}): StudioTemplate =>
  ({ id, name, category, layout, colors, accentOn: "primary", font: "sans", align: "left", editable: ALL, ...extra });

export const STUDIO_TEMPLATES: readonly StudioTemplate[] = [
  // Aprobadas en C1/C2a (mismos colores que lib/physical-card/templates.ts)
  t("oscuro", "Franja lateral", "corporativa", "side-stripe", ["#162033", "#2563EB", "#D4AF37", "#F8FAFC", "#94A3B8"]),
  t("claro", "Minimalista", "minimalista", "minimal", ["#FFFFFF", "#0F172A", "#2563EB", "#0F172A", "#64748B"], { accentOn: "secondary" }),
  t("diagonal", "Diagonal ejecutiva", "premium", "diagonal", ["#07101F", "#2563EB", "#D4AF37", "#F8FAFC", "#94A3B8"]),
  t("llamativo", "Banda inferior", "corporativa", "bottom-band", ["#F8FAFC", "#2563EB", "#D4AF37", "#0F172A", "#475569"]),
  // Corporativa
  t("bandasuperior", "Banda superior", "corporativa", "top-band", ["#FFFFFF", "#0B2350", "#19D3E8", "#0B1426", "#4B5768"]),
  t("marco", "Marco ejecutivo", "corporativa", "frame", ["#F4F7FB", "#0A84D6", "#0A84D6", "#08183A", "#4B5768"]),
  // Minimalista
  t("lineafina", "Línea fina", "minimalista", "minimal-line", ["#FFFFFF", "#111827", "#111827", "#111827", "#6B7280"], { align: "center", fixedAlign: true }),
  t("puntoacento", "Punto de acento", "minimalista", "corner-dot", ["#FAFAF9", "#EA580C", "#EA580C", "#1C1917", "#78716C"]),
  // Premium
  t("marcodorado", "Marco dorado", "premium", "gold-border", ["#0B0F19", "#C9A227", "#C9A227", "#F5F0E1", "#B8AE93"], { accentOn: "secondary", font: "serif", align: "center", fixedAlign: true }),
  t("monograma", "Monograma", "premium", "monogram", ["#111111", "#C9A227", "#C9A227", "#FAFAFA", "#A3A3A3"], { font: "serif" }),
  t("noir", "Noir", "premium", "noir", ["#050505", "#C9A227", "#C9A227", "#F5F5F4", "#A8A29E"], { font: "serif" }),
  // Tecnológica
  t("cuadricula", "Cuadrícula", "tecnologica", "grid", ["#0B1220", "#19D3E8", "#19D3E8", "#E6F1FF", "#8FA3C4"], { font: "mono" }),
  t("circuito", "Circuito", "tecnologica", "circuit", ["#06141F", "#22C55E", "#22C55E", "#ECFDF5", "#86A99A"], { font: "mono" }),
  t("dividida", "Panel dividido", "tecnologica", "split", ["#FFFFFF", "#1E3A8A", "#19D3E8", "#0F172A", "#475569"]),
  // Creativa
  t("ondas", "Ondas", "creativa", "waves", ["#FFFFFF", "#7C3AED", "#EC4899", "#1E1B4B", "#6B7280"]),
  t("bloques", "Bloques", "creativa", "blocks", ["#FFFBEB", "#F97316", "#FACC15", "#1C1917", "#78716C"]),
  t("circulos", "Círculos", "creativa", "circles", ["#F0FDFA", "#0D9488", "#5EEAD4", "#042F2E", "#4B6B68"]),
  // Marca personal
  t("iniciales", "Insignia con iniciales", "personal", "badge", ["#FFFFFF", "#0A84D6", "#0A84D6", "#08183A", "#4B5768"]),
  t("firma", "Firma", "personal", "signature", ["#FDFBF7", "#9A3412", "#9A3412", "#1C1917", "#78716C"], { font: "serif", align: "center", fixedAlign: true }),
  t("retrato", "Retrato", "personal", "portrait", ["#0F172A", "#38BDF8", "#38BDF8", "#F8FAFC", "#94A3B8"]),
];

/** C2b.2 · Valor de `plantilla` para «Subir mi propio diseño» (gráfica del cliente en frente y reverso). */
export const STUDIO_CUSTOM_OPTION = "propio";
export const STUDIO_TEMPLATE_IDS = STUDIO_TEMPLATES.map(x => x.id);
export const getStudioTemplate = (id: unknown) => STUDIO_TEMPLATES.find(x => x.id === id);
