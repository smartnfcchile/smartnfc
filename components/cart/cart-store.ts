// B3.1/B3.2 · Estado del carrito en el navegador. Guarda en localStorage SOLO { id, quantity, options } de productos
// habilitados: `options` son elecciones de diseño confirmadas (estilo, color), nunca datos personales ni precios.
// Los datos del comprador NO pasan por aquí: viven en memoria del formulario. Los precios siempre los calcula el servidor.
// C2a · Los productos de Studio guardan además `design` (textos impresos de SU tarjeta). No se envía al cálculo de precios.
// C2b.2 · Varias líneas de tarjeta (`key`). Las imágenes del diseño viven en IndexedDB (image-store); aquí solo su referencia.
"use client";
import { useSyncExternalStore } from "react";
import { CART_MAX_LINES, CART_MAX_QTY, isCartProductId, isMultiLineProduct, lineKeyFor, type CartProductId } from "../../lib/cart/products";
import { isStudioProduct, sanitizeStudioDesign, type StudioDesign } from "../../lib/physical-card/public-design";
import type { LocalDesign, LocalDraft } from "../../lib/physical-local/design";
import { isLocalProduct, localOptionsOf, sanitizeLocalLineDesign } from "../../lib/physical-local/order";

export const CART_STORAGE_KEY = "smartnfc:cart:v1";
/** C2b.2 · `key` identifica la línea: la tarjeta admite varias líneas con diseños distintos. */
/** L3 · `local`: diseño de un soporte de acrílico (Studio Local); sus opciones llevan plantilla y orientación. */
export type StoredItem = { key: string; id: CartProductId; quantity: number; options?: Record<string, string>; design?: StudioDesign; local?: LocalDesign };
const EMPTY: StoredItem[] = [];
let cache: StoredItem[] | null = null;
let storageFailed = false;
const listeners = new Set<() => void>();
// L3 · Valores con guion (plantillas de Studio Local, p. ej. «resenas-premium»).
const OPTION = /^[a-z][a-z-]{0,29}$/;

function sanitizeOptions(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 8)) if (OPTION.test(k) && typeof v === "string" && OPTION.test(v)) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}
/** Valida lo leído del navegador. Carritos anteriores (sin `key`): una línea por producto, con el id como identificador. */
export function sanitizeStoredItems(raw: unknown): StoredItem[] {
  if (!Array.isArray(raw)) return EMPTY;
  const out: StoredItem[] = [];
  const used = new Set<string>();
  for (const it of raw) {
    if (out.length >= CART_MAX_LINES) break;
    const r = (it && typeof it === "object" ? it : {}) as { key?: unknown; id?: unknown; quantity?: unknown; options?: unknown; design?: unknown; local?: unknown };
    if (!isCartProductId(r.id) || !Number.isInteger(r.quantity) || (r.quantity as number) < 1) continue;
    if (!isMultiLineProduct(r.id) && out.some(o => o.id === r.id)) continue;
    const options = sanitizeOptions(r.options);
    const design = isStudioProduct(r.id) ? sanitizeStudioDesign(r.design) : null;
    const local = isLocalProduct(r.id) ? sanitizeLocalLineDesign(r.local) : null;
    out.push({ key: lineKeyFor(r.id, r.key, used), id: r.id, quantity: Math.min(r.quantity as number, CART_MAX_QTY), ...(options ? { options } : {}), ...(design ? { design } : {}), ...(local ? { local } : {}) });
  }
  return out;
}
function read(): StoredItem[] {
  if (cache) return cache;
  try { cache = sanitizeStoredItems(JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) ?? "[]")); } catch { cache = EMPTY; }
  return cache;
}
/** Escribe el carrito. Devuelve false si el navegador no pudo guardarlo (lleno o bloqueado): el carrito queda en memoria y se avisa. */
function write(items: StoredItem[]): boolean {
  cache = items;
  let ok = true;
  try {
    if (items.length) window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items));
    else window.localStorage.removeItem(CART_STORAGE_KEY);
  } catch { ok = false; }
  storageFailed = !ok;
  listeners.forEach(l => l());
  return ok;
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
/** True si el último guardado falló: la interfaz debe avisar (nunca pérdida silenciosa). */
export const useCartStorageFailed = () => useSyncExternalStore(subscribe, () => storageFailed, () => false);
export const cartCount = (items: readonly StoredItem[]) => items.reduce((a, i) => a + i.quantity, 0);
/** Unidades disponibles para un producto (el tope se aplica al total de sus líneas). */
export const remainingFor = (items: readonly StoredItem[], id: CartProductId, exceptKey?: string) => CART_MAX_QTY - items.filter(i => i.id === id && i.key !== exceptKey).reduce((a, i) => a + i.quantity, 0);
const newKey = (items: readonly StoredItem[]) => { let k = ""; do k = "c" + Math.random().toString(36).slice(2, 10); while (!k || items.some(i => i.key === k)); return k; };

/** Desde las páginas de producto: suma a la línea sin diseño de ese producto (o crea una). */
export function addToCart(id: CartProductId, quantity = 1) {
  const items = read();
  const cur = items.find(i => i.id === id && !i.design && !i.options?.plantilla) ?? (isMultiLineProduct(id) ? undefined : items.find(i => i.id === id));
  const q = Math.max(0, Math.min(quantity, remainingFor(items, id)));
  if (!q) return false;
  if (cur) return write(items.map(i => (i.key === cur.key ? { ...i, quantity: i.quantity + q } : i)));
  if (items.length >= CART_MAX_LINES) return false;
  return write([...items, { key: isMultiLineProduct(id) && items.some(i => i.key === id) ? newKey(items) : id, id, quantity: q }]);
}
export function setCartQuantity(key: string, quantity: number) {
  if (!Number.isInteger(quantity) || quantity < 1) return removeFromCart(key);
  const items = read(), line = items.find(i => i.key === key);
  if (!line) return false;
  return write(items.map(i => (i.key === key ? { ...i, quantity: Math.max(1, Math.min(quantity, remainingFor(items, i.id, key))) } : i)));
}
export function setCartOption(key: string, option: string, value: string) {
  if (!OPTION.test(option) || !OPTION.test(value)) return false;
  return write(read().map(i => (i.key === key ? { ...i, options: { ...i.options, [option]: value } } : i)));
}
export type SaveResult = { ok: true; key: string } | { ok: false; error: string };
/**
 * C2a/C2b · Guarda el diseño de Studio en UNA línea: con `key` actualiza solo esa línea (reemplaza opciones y diseño);
 * sin `key` (o si ya no existe) crea una línea nueva de 1 unidad. Las demás líneas no cambian.
 */
export function saveStudioDesign(id: CartProductId, options: Record<string, string>, design: StudioDesign | null, key?: string | null): SaveResult {
  if (!isStudioProduct(id)) return { ok: false, error: "Producto no disponible en Studio." };
  const clean = Object.fromEntries(Object.entries(options).filter(([k, v]) => OPTION.test(k) && OPTION.test(v)));
  const d = sanitizeStudioDesign(design);
  const items = read();
  const apply = (i: StoredItem): StoredItem => { const { design: _old, ...rest } = i; void _old; return { ...rest, options: clean, ...(d ? { design: d } : {}) }; };
  if (key && items.some(i => i.key === key && i.id === id)) return write(items.map(i => (i.key === key ? apply(i) : i))) ? { ok: true, key } : { ok: false, error: STORAGE_ERROR };
  if (items.length >= CART_MAX_LINES) return { ok: false, error: `El carrito admite hasta ${CART_MAX_LINES} líneas.` };
  if (remainingFor(items, id) < 1) return { ok: false, error: `Máximo ${CART_MAX_QTY} unidades en total.` };
  const k = newKey(items);
  return write([...items, apply({ key: k, id, quantity: 1 })]) ? { ok: true, key: k } : { ok: false, error: STORAGE_ERROR };
}
/** Duplica una línea (1 unidad, a continuación). El diseño se copia; las imágenes se comparten por referencia, sin copiar archivos. */
export function duplicateLine(key: string): SaveResult {
  const items = read(), i = items.findIndex(x => x.key === key);
  if (i < 0) return { ok: false, error: "La línea ya no existe." };
  const src = items[i];
  if (!isMultiLineProduct(src.id)) return { ok: false, error: "Este producto no admite líneas separadas." };
  if (items.length >= CART_MAX_LINES) return { ok: false, error: `El carrito admite hasta ${CART_MAX_LINES} líneas.` };
  if (remainingFor(items, src.id) < 1) return { ok: false, error: `Máximo ${CART_MAX_QTY} unidades en total.` };
  const k = newKey(items);
  const copy: StoredItem = JSON.parse(JSON.stringify({ ...src, key: k, quantity: 1 }));
  return write([...items.slice(0, i + 1), copy, ...items.slice(i + 1)]) ? { ok: true, key: k } : { ok: false, error: STORAGE_ERROR };
}
/**
 * L3 · Guarda un soporte de acrílico de Studio Local en UNA línea: con `key` actualiza esa línea (formato, plantilla,
 * orientación y diseño; la cantidad se conserva salvo que se indique); sin `key` crea una línea nueva con `quantity`.
 * Las imágenes se referencian por id (IndexedDB), sin copiar archivos.
 */
export function saveLocalDesign(draft: LocalDraft, opts: { key?: string | null; quantity?: number } = {}): SaveResult {
  const id = draft.support as CartProductId;
  if (!isLocalProduct(id)) return { ok: false, error: "Formato no disponible." };
  const local = sanitizeLocalLineDesign(draft.design) ?? {};
  const options = localOptionsOf(draft);
  const items = read();
  const cur = opts.key ? items.find(i => i.key === opts.key && isLocalProduct(i.id)) : undefined;
  const want = Math.max(1, Math.floor(opts.quantity ?? cur?.quantity ?? 1));
  const room = remainingFor(items, id, cur?.key);
  if (room < 1) return { ok: false, error: `Máximo ${CART_MAX_QTY} unidades en total.` };
  const quantity = Math.min(want, room);
  if (cur) return write(items.map(i => (i.key === cur.key ? { key: i.key, id, quantity, options, local } : i))) ? { ok: true, key: cur.key } : { ok: false, error: STORAGE_ERROR };
  if (items.length >= CART_MAX_LINES) return { ok: false, error: `El carrito admite hasta ${CART_MAX_LINES} líneas.` };
  const k = newKey(items);
  return write([...items, { key: k, id, quantity, options, local }]) ? { ok: true, key: k } : { ok: false, error: STORAGE_ERROR };
}
export const STORAGE_ERROR = "No pudimos guardar en este navegador (almacenamiento lleno o bloqueado). Tus cambios siguen en pantalla: no cierres la página y libera espacio o usa otro navegador.";
/** Lo que se envía al cálculo de precios: identificador de línea, producto, cantidad y opciones. Nunca textos ni imágenes. */
export const pricingItems = (items: readonly StoredItem[]) => items.map(({ key, id, quantity, options }) => ({ key, id, quantity, ...(options ? { options } : {}) }));
export const removeFromCart = (key: string) => write(read().filter(i => i.key !== key));
export const clearCart = () => write(EMPTY);
