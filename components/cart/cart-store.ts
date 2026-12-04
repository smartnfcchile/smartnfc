// B3.1/B3.2 · Estado del carrito en el navegador. Guarda en localStorage SOLO { id, quantity, options } de productos
// habilitados: `options` son elecciones de diseño confirmadas (estilo, color), nunca datos personales ni precios.
// Los datos del comprador NO pasan por aquí: viven en memoria del formulario. Los precios siempre los calcula el servidor.
// C2a · Los productos de Studio guardan además `design` (textos impresos de SU tarjeta). No se envía al cálculo de precios.
"use client";
import { useSyncExternalStore } from "react";
import { CART_MAX_QTY, isCartProductId, type CartProductId } from "../../lib/cart/products";
import { isStudioProduct, sanitizeStudioDesign, type StudioDesign } from "../../lib/physical-card/public-design";

export const CART_STORAGE_KEY = "smartnfc:cart:v1";
export type StoredItem = { id: CartProductId; quantity: number; options?: Record<string, string>; design?: StudioDesign };
const EMPTY: StoredItem[] = [];
let cache: StoredItem[] | null = null;
const listeners = new Set<() => void>();
const OPTION = /^[a-z]{1,20}$/;

function sanitizeOptions(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 8)) if (OPTION.test(k) && typeof v === "string" && OPTION.test(v)) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}
export function sanitizeStoredItems(raw: unknown): StoredItem[] {
  if (!Array.isArray(raw)) return EMPTY;
  const out: StoredItem[] = [];
  for (const it of raw) {
    const r = (it && typeof it === "object" ? it : {}) as { id?: unknown; quantity?: unknown; options?: unknown; design?: unknown };
    if (isCartProductId(r.id) && Number.isInteger(r.quantity) && (r.quantity as number) >= 1 && !out.some(o => o.id === r.id)) {
      const options = sanitizeOptions(r.options);
      const design = isStudioProduct(r.id) ? sanitizeStudioDesign(r.design) : null;
      out.push({ id: r.id, quantity: Math.min(r.quantity as number, CART_MAX_QTY), ...(options ? { options } : {}), ...(design ? { design } : {}) });
    }
  }
  return out;
}
function read(): StoredItem[] {
  if (cache) return cache;
  try { cache = sanitizeStoredItems(JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) ?? "[]")); } catch { cache = EMPTY; }
  return cache;
}
function write(items: StoredItem[]) {
  cache = items;
  try {
    if (items.length) window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    else window.localStorage.removeItem(CART_STORAGE_KEY);
  } catch { /* sin almacenamiento: el carrito vive en memoria */ }
  listeners.forEach(l => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => { if (e.key === CART_STORAGE_KEY) { cache = null; l(); } };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(l); window.removeEventListener("storage", onStorage); };
}

/** Lectura directa (fuera de la hidratación), p. ej. para cargar un editor al montarse. */
export const readCartItems = () => read();
export const useCartItems = () => useSyncExternalStore(subscribe, read, () => EMPTY);
export const cartCount = (items: readonly StoredItem[]) => items.reduce((a, i) => a + i.quantity, 0);
export function addToCart(id: CartProductId, quantity = 1) {
  const items = read();
  const cur = items.find(i => i.id === id);
  write(cur ? items.map(i => (i.id === id ? { ...i, quantity: Math.min(i.quantity + quantity, CART_MAX_QTY) } : i)) : [...items, { id, quantity: Math.min(quantity, CART_MAX_QTY) }]);
}
export function setCartQuantity(id: CartProductId, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1) return removeFromCart(id);
  write(read().map(i => (i.id === id ? { ...i, quantity: Math.min(quantity, CART_MAX_QTY) } : i)));
}
export function setCartOption(id: CartProductId, key: string, value: string) {
  if (!OPTION.test(key) || !OPTION.test(value)) return;
  write(read().map(i => (i.id === id ? { ...i, options: { ...i.options, [key]: value } } : i)));
}
/** C2a/C2b · Guarda el diseño de Studio de un producto: REEMPLAZA sus opciones (p. ej. `plantilla`) y su diseño. Si no está, lo agrega. */
export function saveStudioDesign(id: CartProductId, options: Record<string, string>, design: StudioDesign | null) {
  if (!isStudioProduct(id)) return;
  const clean = Object.fromEntries(Object.entries(options).filter(([k, v]) => OPTION.test(k) && OPTION.test(v)));
  const d = sanitizeStudioDesign(design);
  const items = read();
  const apply = (i: StoredItem): StoredItem => { const { design: _old, ...rest } = i; void _old; return { ...rest, options: clean, ...(d ? { design: d } : {}) }; };
  write(items.some(i => i.id === id) ? items.map(i => (i.id === id ? apply(i) : i)) : [...items, apply({ id, quantity: 1 })]);
}
/** Lo que se envía al cálculo de precios: nunca los textos del diseño. */
export const pricingItems = (items: readonly StoredItem[]) => items.map(({ id, quantity, options }) => ({ id, quantity, ...(options ? { options } : {}) }));
export const removeFromCart = (id: CartProductId) => write(read().filter(i => i.id !== id));
export const clearCart = () => write(EMPTY);
