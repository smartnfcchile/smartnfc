// B3.2 · Productos habilitados para el carrito: ÚNICA lista, por línea comercial. Módulo liviano (sin catálogo) para
// que servidor y navegador compartan la misma fuente. Habilitar un producto = agregarlo aquí; el servidor igual exige
// que el catálogo lo permita (purchasability) y que se cumplan sus requisitos (requirements).
// Locales y membresías: preparados en la arquitectura, NO habilitados (listas vacías). Empresas y Soluciones: cotización.
import { CANTIDAD_MAX } from "../../content/flows/personas";

export const CART_ENABLED_BY_LINE = {
  personas: ["CARD", "CARD_REPLACEMENT"],
  mascotas: ["PET_TAG", "PET_TAG_CUSTOM", "PET_TAG_REPLACEMENT"],
  locales: [],
  empresas: [],
  soluciones: [],
} as const satisfies Record<string, readonly string[]>;

export const CART_PRODUCT_IDS = [...CART_ENABLED_BY_LINE.personas, ...CART_ENABLED_BY_LINE.mascotas] as const;
export type CartProductId = (typeof CART_PRODUCT_IDS)[number];
export const isCartProductId = (v: unknown): v is CartProductId => typeof v === "string" && (CART_PRODUCT_IDS as readonly string[]).includes(v);
/** Límite por producto: el del configurador de Personas. Desde 1.000 unidades, cotización. */
export const CART_MAX_QTY = CANTIDAD_MAX;
/** Reposiciones: requieren verificar la titularidad de una unidad existente (sesión de la cuenta titular). */
export const REPLACEMENT_KIND: Partial<Record<CartProductId, "card" | "pet">> = { CARD_REPLACEMENT: "card", PET_TAG_REPLACEMENT: "pet" };
