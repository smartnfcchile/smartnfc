// C2b.2 · Imágenes de SmartNFC Studio en el navegador (IndexedDB, sin servicios externos ni dependencias).
// - Se guarda el ORIGINAL intacto (mismos bytes del archivo) y, aparte, una copia optimizada para la vista previa.
// - Solo PNG (con transparencia) y JPG, hasta 15 MB. Se valida el contenido real (firma y decodificación), no la extensión.
// - Las dimensiones se leen de la cabecera ANTES de decodificar, para no agotar la memoria con imágenes enormes.
// - Nada se envía al servidor ni se publica en URLs: la vista previa usa URLs locales del navegador (blob:), revocables.
// - Errores de almacenamiento (lleno, bloqueado, modo privado): se informan; nunca se pierde un diseño en silencio.
"use client";
import { readCartItems } from "../cart/cart-store";
import type { StudioDesign } from "../../lib/physical-card/public-design";

/** Borrador de Studio en este navegador (plantilla y diseño en curso). */
export const STUDIO_DRAFT_KEY = "smartnfc:studio:draft:v2";
export const designImageIds = (d: StudioDesign | null | undefined) => Object.values(d?.images ?? {}).map(i => i!.id);
/** Referencias en uso: todas las líneas del carrito y el borrador (`extra`: diseño en pantalla aún no guardado). */
export function referencedImageIds(extra?: StudioDesign | null): Set<string> {
  const ids = new Set<string>(readCartItems().flatMap(i => designImageIds(i.design)));
  try { designImageIds((JSON.parse(window.localStorage.getItem(STUDIO_DRAFT_KEY) ?? "null") as { design?: StudioDesign } | null)?.design).forEach(id => ids.add(id)); } catch { /* sin borrador */ }
  designImageIds(extra).forEach(id => ids.add(id));
  return ids;
}
/** Limpieza segura: nunca borra una imagen que use otra tarjeta o el borrador. Errores: se ignoran (no hay pérdida). */
export const pruneUnusedImages = (extra?: StudioDesign | null) => pruneImages(referencedImageIds(extra)).catch(() => 0);

export type ImageKind = "logo" | "photo" | "art";
export type ImageType = "image/png" | "image/jpeg";
export type StoredImage = { id: string; kind: ImageKind; type: ImageType; w: number; h: number; bytes: number; name: string; original: Blob; preview: Blob; createdAt: number };
export const IMAGE_LIMITS = { maxBytes: 15 * 1024 * 1024, maxSide: 12000, maxPixels: 40_000_000, minSide: 16 } as const;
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
  unavailable: "Este navegador no permite guardar imágenes (modo privado o almacenamiento bloqueado). Tu diseño sin imágenes sigue guardado.",
} as const;

/** Tipo real por la firma del archivo (no por la extensión ni el tipo declarado). */
export function sniffType(head: Uint8Array): ImageType | null {
  if (head.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b)) return "image/png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  return null;
}
/** Dimensiones desde la cabecera (PNG: IHDR; JPG: primer marcador SOF). Null si la cabecera no es válida. */
export function headerSize(buf: Uint8Array, type: ImageType): { w: number; h: number } | null {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (type === "image/png") return buf.length >= 24 && String.fromCharCode(...buf.subarray(12, 16)) === "IHDR" ? { w: v.getUint32(16), h: v.getUint32(20) } : null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    const len = v.getUint16(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: v.getUint16(i + 5), w: v.getUint16(i + 7) };
    i += 2 + len;
  }
  return null;
}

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
  const dims = headerSize(head, type);
  if (!dims || !dims.w || !dims.h) throw new ImageError(IMAGE_ERRORS.corrupt);
  if (dims.w > IMAGE_LIMITS.maxSide || dims.h > IMAGE_LIMITS.maxSide || dims.w * dims.h > IMAGE_LIMITS.maxPixels) throw new ImageError(IMAGE_ERRORS.dims);
  if (dims.w < IMAGE_LIMITS.minSide || dims.h < IMAGE_LIMITS.minSide) throw new ImageError(IMAGE_ERRORS.tiny);
  let preview: Blob;
  try { preview = await makePreview(file, type, dims.w, dims.h, kind); } catch { throw new ImageError(IMAGE_ERRORS.corrupt); }
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota !== undefined && est.usage !== undefined && est.quota - est.usage < (file.size + preview.size) * 1.2) throw new ImageError(IMAGE_ERRORS.quota);
  } catch (e) { if (e instanceof ImageError) throw e; }
  // El original se guarda con sus bytes exactos (sin re-codificar).
  const rec: StoredImage = { id: newId(), kind, type, w: dims.w, h: dims.h, bytes: file.size, name: file.name.slice(0, 120), original: file.slice(0, file.size, type), preview, createdAt: Date.now() };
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
