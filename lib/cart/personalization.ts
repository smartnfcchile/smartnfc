// B3.2 · Personalización por producto. Solo opciones CONFIRMADAS; lo no especificado queda como decisión pendiente.
// - Tarjeta: estilo y color del configurador aprobado de Personas (F1, content/flows/personas.ts).
// - Chapita personalizada: sin especificación comercial confirmada → no se puede completar (bloquea la compra real).
// No hay carga de archivos ni almacenamiento de imágenes en esta etapa. Las opciones son de diseño, no datos personales.
import { PERSONAS_LABELS } from "../../content/flows/personas";
import type { CartProductId } from "./products";
import { STUDIO_CUSTOM_OPTION, STUDIO_TEMPLATES } from "../physical-card/studio-templates";
import { LOCAL_TEMPLATES } from "../physical-local/design";

/** L3 · Soportes de acrílico: plantilla de Studio Local (el diseño completo viaja aparte, como en la tarjeta). */
const LOCAL_SPEC = {
  fields: [{ key: "plantilla", label: "Plantilla Studio Local", options: LOCAL_TEMPLATES.map(t => ({ value: t.id, label: t.name })), required: true },
    { key: "orientacion", label: "Orientación", options: [{ value: "vertical", label: "Vertical" }, { value: "horizontal", label: "Horizontal (provisional)" }], required: false },
  ],
  pending: ["Especificaciones industriales del acrílico (medidas, sangrado, chip NFC, impresión) por confirmar con el fabricante"],
  blocksPurchase: false,
} as const;

export type PersonalizationField = { key: string; label: string; options: readonly { value: string; label: string }[]; required: boolean };
/** `satisfiedBy` (C2b): si esa opción tiene un valor válido, los campos obligatorios restantes no faltan. */
export type PersonalizationSpec = { fields: readonly PersonalizationField[]; pending: readonly string[]; blocksPurchase: boolean; satisfiedBy?: string };
export type PersonalizationValues = Record<string, string>;

const opts = (o: Record<string, string>) => Object.entries(o).map(([value, label]) => ({ value, label }));

export const PERSONALIZATION: Partial<Record<CartProductId, PersonalizationSpec>> = {
  CARD: {
    fields: [
      { key: "estilo", label: "Estilo", options: opts(PERSONAS_LABELS.estilo), required: true },
      { key: "color", label: "Color", options: opts(PERSONAS_LABELS.color), required: true },
      // C2b · Plantilla de SmartNFC Studio (catálogo cerrado). Alternativa a estilo + color; el precio no cambia.
      { key: "plantilla", label: "Plantilla Studio", options: [...STUDIO_TEMPLATES.map(t => ({ value: t.id, label: t.name })), { value: STUDIO_CUSTOM_OPTION, label: "Diseño propio" }], required: false },
    ],
    satisfiedBy: "plantilla",
    pending: ["Texto o nombre impreso en la tarjeta", "Logotipo o imagen propia (requiere almacenamiento de archivos)", "Material, terminación y formato", "Diseños distintos dentro de un mismo pedido"],
    blocksPurchase: false,
  },
  LOCAL_MINI: LOCAL_SPEC, LOCAL_STANDARD: LOCAL_SPEC, LOCAL_XL: LOCAL_SPEC,
  PET_TAG_CUSTOM: {
    fields: [],
    pending: ["Qué se personaliza en la chapita (texto, nombre, diseño)", "Formato, tamaño, material y colores disponibles"],
    blocksPurchase: true,
  },
};

/** Conserva solo claves y valores confirmados. Devuelve los campos obligatorios que faltan. */
export function cleanPersonalization(id: CartProductId, raw: unknown): { values: PersonalizationValues; missing: string[] } {
  const spec = PERSONALIZATION[id];
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const values: PersonalizationValues = {};
  const missing: string[] = [];
  for (const f of spec?.fields ?? []) {
    const v = r[f.key];
    if (typeof v === "string" && f.options.some(o => o.value === v)) values[f.key] = v;
    else if (f.required) missing.push(f.label);
  }
  if (spec?.satisfiedBy && values[spec.satisfiedBy]) return { values, missing: [] };
  return { values, missing };
}

export const personalizationLabels = (id: CartProductId, values: PersonalizationValues) =>
  (PERSONALIZATION[id]?.fields ?? []).filter(f => values[f.key]).map(f => `${f.label}: ${f.options.find(o => o.value === values[f.key])!.label}`);
