// C2b.2 · Imágenes de SmartNFC Studio en el navegador (IndexedDB, sin servicios externos ni dependencias).
// - Se guarda el ORIGINAL intacto (mismos bytes del archivo) y, aparte, una copia optimizada para la vista previa.
// - Solo PNG (con transparencia) y JPG, hasta 15 MB. Se valida el contenido real (firma y decodificación), no la extensión.
// - Las dimensiones se leen de la cabecera ANTES de decodificar, para no agotar la memoria con imágenes enormes.
// - Nada se envía al servidor ni se publica en URLs: la vista previa usa URLs locales del navegador (blob:), revocables.
// - Errores de almacenamiento (lleno, bloqueado, modo privado): se informan; nunca se pierde un diseño en silencio.
"use client";
import { LOCAL_DRAFT_KEY, localImageIds, type LocalDesign } from "../../lib/physical-local/design";
import { readCartItems } from "../cart/cart-store";
import type { StudioDesign } from "../../lib/physical-card/public-design";

/** Borrador de Studio en este navegador (plantilla y diseño en curso). */
export const STUDIO_DRAFT_KEY = "smartnfc:studio:draft:v2";
export const designImageIds = (d: StudioDesign | null | undefined) => Object.values(d?.images ?? {}).map(i => i!.id);
/** Referencias en uso: todas las líneas del carrito y el borrador (`extra`: diseño en pantalla aún no guardado). */
export function referencedImageIds(extra?: StudioDesign | null): Set<string> {
  // L3 · Incluye los soportes de acrílico del carrito (`local`).
  const ids = new Set<string>(readCartItems().flatMap(i => [...designImageIds(i.design), ...localImageIds(i.local)]));
  try { designImageIds((JSON.parse(window.localStorage.getItem(STUDIO_DRAFT_KEY) ?? "null") as { design?: StudioDesign } | null)?.design).forEach(id => ids.add(id)); } catch { /* sin borrador */ }
  designImageIds(extra).forEach(id => ids.add(id));
  keptOrderImages().forEach(id => ids.add(id));
  // L2 · Borrador de Studio Local (soportes de acrílico): sus imágenes nunca se limpian mientras existan.
  try { localImageIds((JSON.parse(window.localStorage.getItem(LOCAL_DRAFT_KEY) ?? "null") as { design?: LocalDesign } | null)?.design).forEach(id => ids.add(id)); } catch { /* sin borrador */ }
  return ids;
}
/** Limpieza segura: nunca borra una imagen que use otra tarjeta o el borrador. Errores: se ignoran (no hay pérdida). */
export const pruneUnusedImages = (extra?: StudioDesign | null) => pruneImages(referencedImageIds(extra)).catch(() => 0);

export type ImageKind = "logo" | "photo" | "art";
export type { ImageType } from "../../lib/images/image-header";
import type { ImageType } from "../../lib/images/image-header";
/** `w`/`h`: tamaño VISIBLE (con la orientación EXIF aplicada). `oriented`: registros desde C3b.1 (antes: tamaño sin girar). */
export type StoredImage = { id: string; kind: ImageKind; type: ImageType; w: number; h: number; bytes: number; name: string; original: Blob; preview: Blob; createdAt: number; orientation?: number; oriented?: boolean };
export { IMAGE_LIMITS } from "../../lib/images/image-header";
import { IMAGE_LIMITS } from "../../lib/images/image-header";
const PREVIEW_SIDE: Record<ImageKind, number> = { logo: 800, photo: 800, art: 1600 };
const DB = "smartnfc-studio", STORE = "images";

export class ImageError extends Error {}
export const IMAGE_ERRORS = {
  size: "El archivo supera 15 MB.",
  format: "Solo se aceptan imágenes PNG o JPG.",
  corrupt: "El archivo no es una imagen PNG o JPG válida o está dañado.",
  dims: `La imagen es demasiado grande para procesarla en el navegador (máximo ${IMAGE_LIMITS.maxSide} px por lado y 40 megapíxeles).`,
  tiny: "La imagen es demasiado pequeña.",
  quota: "No hay espacio suficiente en este navegador para guardar la imagen. Libera espacio o quita otras imágenes de tus tarjetas.",
  missing: "La imagen ya no está guardada en este navegador.",
  reupload: "Vuelve a subir esta foto en Studio: su orientación necesita actualizarse.",
  unavailable: "Este navegador no permite guardar imágenes (modo privado o almacenamiento bloqueado). Tu diseño sin imágenes sigue guardado.",
} as const;

export { sniffType, headerSize } from "../../lib/images/image-header";
import { headerSize, imageTraits, orientedSize, sniffType } from "../../lib/images/image-header";
import type { ImagePlan } from "../../lib/orders/image-plan";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") return reject(new ImageError(IMAGE_ERRORS.unavailable));
    let req: IDBOpenDBRequest;
    try { req = indexedDB.open(DB, 1); } catch { return reject(new ImageError(IMAGE_ERRORS.unavailable)); }
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" }); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(new ImageError(IMAGE_ERRORS.unavailable));
    req.onblocked = () => reject(new ImageError(IMAGE_ERRORS.unavailable));
  });
}
const isQuota = (e: unknown) => !!e && typeof e === "object" && "name" in e && /Quota/i.test(String((e as { name: string }).name));
async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  return new Promise<T | undefined>((resolve, reject) => {
    let result: T | undefined;
    try {
      const t = db.transaction(STORE, mode);
      const r = fn(t.objectStore(STORE));
      if (r) r.onsuccess = () => { result = r.result; };
      t.oncomplete = () => { db.close(); resolve(result); };
      const fail = () => { db.close(); reject(new ImageError(isQuota(t.error) ? IMAGE_ERRORS.quota : IMAGE_ERRORS.unavailable)); };
      t.onerror = fail; t.onabort = fail;
    } catch (e) { db.close(); reject(new ImageError(isQuota(e) ? IMAGE_ERRORS.quota : IMAGE_ERRORS.unavailable)); }
  });
}

const newId = () => "i" + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join("") + Date.now().toString(36);

/** Copia optimizada (lado mayor acotado). PNG conserva la transparencia; JPG se re-comprime solo en la copia. */
async function makePreview(file: Blob, type: ImageType, w: number, h: number, kind: ImageKind): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  try {
    const k = Math.min(1, PREVIEW_SIDE[kind] / Math.max(w, h));
    if (k === 1) return file.slice(0, file.size, type); // ya es liviana: la copia es el mismo archivo (decodificado = válido)
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * k)); canvas.height = Math.max(1, Math.round(h * k));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ImageError(IMAGE_ERRORS.corrupt);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, type, type === "image/jpeg" ? 0.88 : undefined));
    if (!blob) throw new ImageError(IMAGE_ERRORS.corrupt);
    return blob;
  } finally { bmp.close(); }
}

/** Valida y guarda una imagen. Devuelve su referencia (id) y tamaño natural del ORIGINAL. */
export async function importImage(file: File, kind: ImageKind): Promise<{ id: string; w: number; h: number }> {
  if (file.size > IMAGE_LIMITS.maxBytes) throw new ImageError(IMAGE_ERRORS.size);
  const head = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  const type = sniffType(head);
  if (!type) throw new ImageError(IMAGE_ERRORS.format);
  const raw = headerSize(head, type);
  if (!raw || !raw.w || !raw.h) throw new ImageError(IMAGE_ERRORS.corrupt);
  // C3b.1 · El navegador muestra la foto girada según su EXIF: el diseño usa el tamaño visible (sin deformar).
  const orientation = imageTraits(head, type).orientation;
  const dims = orientedSize(raw.w, raw.h, orientation);
  if (dims.w > IMAGE_LIMITS.maxSide || dims.h > IMAGE_LIMITS.maxSide || dims.w * dims.h > IMAGE_LIMITS.maxPixels) throw new ImageError(IMAGE_ERRORS.dims);
  if (dims.w < IMAGE_LIMITS.minSide || dims.h < IMAGE_LIMITS.minSide) throw new ImageError(IMAGE_ERRORS.tiny);
  let preview: Blob;
  try { preview = await makePreview(file, type, dims.w, dims.h, kind); } catch { throw new ImageError(IMAGE_ERRORS.corrupt); }
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota !== undefined && est.usage !== undefined && est.quota - est.usage < (file.size + preview.size) * 1.2) throw new ImageError(IMAGE_ERRORS.quota);
  } catch (e) { if (e instanceof ImageError) throw e; }
  // El original se guarda con sus bytes exactos (sin re-codificar).
  const rec: StoredImage = { id: newId(), kind, type, w: dims.w, h: dims.h, bytes: file.size, name: file.name.slice(0, 120), original: file.slice(0, file.size, type), preview, createdAt: Date.now(), orientation, oriented: true };
  await tx("readwrite", s => s.put(rec));
  return { id: rec.id, w: rec.w, h: rec.h };
}

export const getImage = async (id: string) => (await tx<StoredImage>("readonly", s => s.get(id))) ?? null;

const urls = new Map<string, string>();
/** URLs locales (blob:) de las copias optimizadas. `missing`: referencias cuyo archivo ya no está en este navegador. */
export async function previewUrls(ids: string[]): Promise<{ urls: Record<string, string>; missing: string[] }> {
  const out: Record<string, string> = {}, missing: string[] = [];
  for (const id of [...new Set(ids)]) {
    if (urls.has(id)) { out[id] = urls.get(id)!; continue; }
    const rec = await getImage(id).catch(() => null);
    if (!rec) { missing.push(id); continue; }
    const u = URL.createObjectURL(rec.preview);
    urls.set(id, u); out[id] = u;
  }
  return { urls: out, missing };
}

/**
 * Elimina las imágenes que ya no usa ninguna tarjeta del carrito ni el borrador (`keep`). Las compartidas por varias
 * líneas se conservan mientras alguna las use. Las recién subidas (menos de 2 min) también se conservan.
 */
export async function pruneImages(keep: Set<string>): Promise<number> {
  const all = (await tx<StoredImage[]>("readonly", s => s.getAll())) ?? [];
  const gone = all.filter(r => !keep.has(r.id) && Date.now() - r.createdAt > 120_000).map(r => r.id);
  if (gone.length) await tx("readwrite", s => { gone.forEach(id => s.delete(id)); });
  gone.forEach(id => { const u = urls.get(id); if (u) URL.revokeObjectURL(u); urls.delete(id); });
  return gone.length;
}

// ---------- C3b.1 · Versión de producción (se sube al confirmar el pedido; el original sigue en este navegador) ----------
export type ProductionFile = {
  ref: string; blob: Blob; type: ImageType; width: number; height: number; sha256: string;
  variant: "optimized" | "original"; originalBytes: number; originalWidth: number; originalHeight: number;
};
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, "0")).join("");

/**
 * Reduce la imagen al ancho del plan (300/600 ppp + 25 % de margen), sin ampliar ni deformar, con la orientación EXIF
 * aplicada. PNG se mantiene PNG (sin pérdida, con transparencia); JPG se re-comprime con calidad controlada.
 * Se sube el ORIGINAL intacto cuando optimizar comprometería la impresión (perfil de color, CMYK, 16 bits) o no ahorra.
 */
export async function productionVariant(id: string, plan: ImagePlan): Promise<ProductionFile> {
  const rec = await getImage(id);
  if (!rec) throw new ImageError(IMAGE_ERRORS.missing);
  const t = imageTraits(new Uint8Array(await rec.original.slice(0, 256 * 1024).arrayBuffer()), rec.type);
  // Registros anteriores a C3b.1 con foto girada guardaron el tamaño sin girar: no se puede optimizar sin deformar.
  if (!rec.oriented && t.orientation >= 5) throw new ImageError(IMAGE_ERRORS.reupload);
  const upright = t.orientation === 1;
  const base = { ref: id, originalBytes: rec.bytes, originalWidth: rec.w, originalHeight: rec.h, type: rec.type };
  const original = async (): Promise<ProductionFile> => ({ ...base, blob: rec.original, width: rec.w, height: rec.h, variant: "original", sha256: hex(await crypto.subtle.digest("SHA-256", await rec.original.arrayBuffer())) });
  if (upright && (t.icc || t.cmyk || t.deep || plan.targetWidth >= rec.w)) return original();
  const w = Math.min(rec.w, plan.targetWidth), h = Math.max(1, Math.round((w * rec.h) / rec.w));
  const bmp = await createImageBitmap(rec.original, { resizeWidth: w, resizeHeight: h, resizeQuality: "high", imageOrientation: "from-image" });
  let out: Blob | null;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new ImageError(IMAGE_ERRORS.corrupt);
    ctx.drawImage(bmp, 0, 0, w, h);
    out = await new Promise<Blob | null>(r => canvas.toBlob(r, rec.type, rec.type === "image/jpeg" ? (plan.kind === "photo" ? 0.9 : 0.92) : undefined));
    canvas.width = canvas.height = 0; // libera memoria
  } finally { bmp.close(); }
  if (!out) throw new ImageError(IMAGE_ERRORS.corrupt);
  if (upright && out.size >= rec.bytes) return original(); // optimizar no ahorra: se conserva el original
  return { ...base, blob: out, width: w, height: h, variant: "optimized", sha256: hex(await crypto.subtle.digest("SHA-256", await out.arrayBuffer())) };
}

/** Originales de pedidos enviados: se conservan en este navegador mientras el pedido siga editable (por defecto 30 días). */
export const KEPT_ORDERS_KEY = "smartnfc:orders:kept:v1";
type Kept = { number: string; refs: string[]; until: number };
function readKept(): Kept[] {
  try { const v = JSON.parse(window.localStorage.getItem(KEPT_ORDERS_KEY) ?? "[]"); return Array.isArray(v) ? v.filter(k => k && typeof k.number === "string" && Array.isArray(k.refs) && k.until > Date.now()) : []; } catch { return []; }
}
export const keptOrderImages = () => readKept().flatMap(k => k.refs);
export function keepImagesForOrder(number: string, refs: string[], days = 30): boolean {
  try {
    const list = readKept().filter(k => k.number !== number);
    list.push({ number, refs, until: Date.now() + days * 86400_000 });
    window.localStorage.setItem(KEPT_ORDERS_KEY, JSON.stringify(list.slice(-50)));
    return true;
  } catch { return false; }
}
