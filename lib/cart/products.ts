// B3.2 · Productos habilitados para el carrito: ÚNICA lista, por línea comercial. Módulo liviano (sin catálogo) para
// que servidor y navegador compartan la misma fuente. Habilitar un producto = agregarlo aquí; el servidor igual exige
// que el catálogo lo permita (purchasability) y que se cumplan sus requisitos (requirements).
// Locales y membresías: preparados en la arquitectura, NO habilitados (listas vacías). Empresas y Soluciones: cotización.
import { CANTIDAD_MAX } from "../../content/flows/personas";

export const CART_ENABLED_BY_LINE = {
  personas: ["CARD", "CARD_REPLACEMENT"],
  mascotas: ["PET_TAG", "PET_TAG_CUSTOM", "PET_TAG_REPLACEMENT"],
  locales: ["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"], // L3: soportes de acrílico personalizados (Studio Local)
  empresas: [],
  soluciones: [],
} as const satisfies Record<string, readonly string[]>;

export const CART_PRODUCT_IDS = [...CART_ENABLED_BY_LINE.personas, ...CART_ENABLED_BY_LINE.mascotas, ...CART_ENABLED_BY_LINE.locales] as const;
export type CartProductId = (typeof CART_PRODUCT_IDS)[number];
export const isCartProductId = (v: unknown): v is CartProductId => typeof v === "string" && (CART_PRODUCT_IDS as readonly string[]).includes(v);
/** Límite por producto: el del configurador de Personas. Desde 1.000 unidades, cotización. */
export const CART_MAX_QTY = CANTIDAD_MAX;
/** Reposiciones: requieren verificar la titularidad de una unidad existente (sesión de la cuenta titular). */
/** C2b.2 · Productos que admiten varias líneas con diseños distintos (cada línea con su identificador). */
export const CART_MULTI_LINE: readonly CartProductId[] = ["CARD", "LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"];
export const isMultiLineProduct = (id: CartProductId) => CART_MULTI_LINE.includes(id);
/** C2b.2 · Máximo de líneas del carrito (aprobado: 20). */
export const CART_MAX_LINES = 20;
/** Identificador de línea: corto y sin datos personales. */
export const CART_LINE_KEY = /^[A-Za-z0-9_-]{1,24}$/;
/** Asigna identificadores únicos: respeta los válidos; las líneas antiguas usan el id del producto (y sufijos si se repite). */
export function lineKeyFor(id: CartProductId, raw: unknown, used: Set<string>): string {
  let key = typeof raw === "string" && CART_LINE_KEY.test(raw) ? raw : id;
  for (let n = 2; used.has(key); n++) key = `${id}-${n}`;
  used.add(key);
  return key;
}
export const REPLACEMENT_KIND: Partial<Record<CartProductId, "card" | "pet">> = { CARD_REPLACEMENT: "card", PET_TAG_REPLACEMENT: "pet" };
