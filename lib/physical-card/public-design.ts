// C2a · SmartNFC Studio público: diseño de tarjeta para visitantes sin cuenta.
// Capa pura, sin sesión, empresa ni base de datos: reutiliza las plantillas y la validación de impresión del editor
// privado (lib/physical-card) sin depender de sus server actions. El diseño vive en el carrito del navegador.
// - Plantilla y color son las MISMAS opciones confirmadas del carrito (estilo, color): el servidor las valida y fija
//   el precio. Los textos solo acompañan la cotización; no son precio ni arte final.
// - QR y NFC los controla SmartNFC: la vista previa usa un QR de muestra, nunca el código definitivo.
// - Sin imágenes en esta etapa: logoUrl y photoUrl quedan vacíos (el tipo CardSideDesign ya los admite).
import { PHYSICAL_CARD_TEMPLATES, makeTemplateSide, type CardSideDesign } from "./templates";
import { validatePrint, type PrintFinding } from "./validation";
import { COLOR_HEX, type ColorId, type Estilo } from "../personas/answers";
import { ESTILO_PHYSICAL_TEMPLATE } from "../personas/preview-data";
import { PERSONAS_LABELS } from "../../content/flows/personas";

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
export type StudioDesign = Record<StudioTextKey, string>;
export type StudioChoice = { estilo: Estilo; color: ColorId };

export const STUDIO_DEFAULT_CHOICE: StudioChoice = { estilo: "oscuro", color: "azul" };
export const STUDIO_EMPTY_DESIGN: StudioDesign = { name: "", position: "", company: "" };
export const STUDIO_ESTILOS = Object.keys(PERSONAS_LABELS.estilo) as Estilo[];
export const STUDIO_COLORS = Object.keys(PERSONAS_LABELS.color) as ColorId[];
export const isEstilo = (v: unknown): v is Estilo => typeof v === "string" && (STUDIO_ESTILOS as string[]).includes(v);
export const isColor = (v: unknown): v is ColorId => typeof v === "string" && (STUDIO_COLORS as string[]).includes(v);

/** Limpia un texto del diseño: sin controles ni marcado, espacios simples y largo máximo. */
export function cleanStudioText(raw: unknown, max: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/[\u0000-\u001f\u007f<>{}]/g, "").replace(/\s+/g, " ").trimStart().slice(0, max);
}

/** Valida un diseño leído del navegador. Devuelve null si no contiene ningún texto. */
export function sanitizeStudioDesign(raw: unknown): StudioDesign | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const out = { ...STUDIO_EMPTY_DESIGN };
  for (const f of STUDIO_TEXT_FIELDS) out[f.key] = cleanStudioText(r[f.key], f.max).trim();
  return Object.values(out).some(Boolean) ? out : null;
}

export function templateFor(estilo: Estilo) {
  const slug = ESTILO_PHYSICAL_TEMPLATE[estilo];
  const t = PHYSICAL_CARD_TEMPLATES.find(x => x.slug === slug && x.category === "PROFESSIONAL");
  if (!t) throw new Error(`Plantilla física no encontrada: ${slug}`);
  return t;
}

/** Frente y reverso con la plantilla del estilo, el color elegido y los textos del visitante. */
export function studioSides(choice: StudioChoice, design: StudioDesign): { front: CardSideDesign; back: CardSideDesign } {
  const template = templateFor(choice.estilo);
  const hex = COLOR_HEX[choice.color];
  const accent = template.layout === "minimal" ? { secondary: hex } : { primary: hex };
  const name = design.name.trim() || STUDIO_TEXT_FIELDS[0].placeholder;
  const custom = (side: CardSideDesign): CardSideDesign => ({
    ...side, ...accent, name, position: design.position.trim(), company: design.company.trim(), tagline: "",
    logoUrl: "", photoUrl: "", phone: "", email: "", website: "", instagram: "", address: "",
  });
  return { front: custom(makeTemplateSide(template, false)), back: custom(makeTemplateSide(template, true)) };
}

/** Observaciones de impresión útiles para el visitante (sin la sugerencia de logo: no hay carga de imágenes). */
export function studioFindings(choice: StudioChoice, design: StudioDesign): PrintFinding[] {
  const { front, back } = studioSides(choice, design);
  const out = validatePrint(front, back).filter(f => f.level !== "RECOMMENDATION");
  if (!design.name.trim() && !design.company.trim()) out.push({ level: "WARNING", message: "Escribe el nombre o la empresa que irá impreso." });
  return out.filter((f, i, a) => a.findIndex(x => x.message === f.message) === i && f.message !== "Añade un nombre o empresa en el anverso.");
}

/** Resumen de texto para el carrito y el mensaje de cotización. */
export function studioSummary(choice: StudioChoice, design: StudioDesign | null): string {
  const parts = [`Plantilla ${PERSONAS_LABELS.estilo[choice.estilo]}`, `color ${PERSONAS_LABELS.color[choice.color].toLowerCase()}`];
  if (design) for (const f of STUDIO_TEXT_FIELDS) if (design[f.key]) parts.push(`${f.label}: ${design[f.key]}`);
  return parts.join(" · ");
}
