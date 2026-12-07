// C3a/C3b.1 · Almacenamiento de imágenes de pedidos mediante un adaptador. Nunca en la base de datos ni en URLs
// públicas: solo SUPERADMIN las lee a través de una ruta autenticada.
// Claves por contenido: `orders/{pedido}/{sha256}.{png|jpg}` → un archivo compartido por varias líneas se guarda una
// sola vez por pedido (sin deduplicar entre pedidos: borrar uno nunca afecta a otro).
// Adaptadores:
//  - local (disco aislado, fuera de /public, ignorado por Git): el navegador sube a nuestra ruta («server»).
//  - Vercel Blob privado (lib/orders/blob-storage.ts): subida DIRECTA con permiso temporal («direct»). Preparado y
//    probado solo contra una simulación del contrato; no hay almacén remoto creado ni conectado.
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";

export type StoredObject = { key: string; size: number; uploadedAt: Date };
export type UploadGrant =
  | { mode: "server"; url: string }
  | { mode: "direct"; pathname: string; handleUploadUrl: string };

export interface OrderAssetStorage {
  readonly name: string;
  /** C3b.2 · Prefijo autorizado del entorno (`orders/` producción, `preview/orders/` Preview). Toda clave debe estar dentro. */
  readonly prefix: AssetPrefix;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  /** C3b.2 · Lectura en flujo continuo (descargas grandes sin cargar el archivo completo en memoria ni en la respuesta). */
  stream?(key: string): Promise<ReadableStream<Uint8Array> | null>;
  remove(key: string): Promise<void>;
  list(prefix: string): Promise<StoredObject[]>;
  /** Cómo sube el navegador este archivo. «server»: a nuestra ruta (valida y guarda). «direct»: al almacenamiento. */
  uploadGrant(key: string): UploadGrant;
}

// ---------- C3b.2 · Prefijo por entorno ----------
export const ASSET_PREFIXES = { production: "orders/", preview: "preview/orders/" } as const;
export type AssetPrefix = (typeof ASSET_PREFIXES)[keyof typeof ASSET_PREFIXES];
const isAssetPrefix = (v: string): v is AssetPrefix => v === ASSET_PREFIXES.production || v === ASSET_PREFIXES.preview;
export class AssetScopeError extends Error { constructor() { super("Ruta fuera del prefijo autorizado."); } }

/**
 * Prefijo autorizado, validado solo en servidor. Producción (VERCEL_ENV=production) exige `orders/`; Preview y
 * Development en Vercel exigen `preview/orders/` (nunca el de producción). En Vercel, o con Blob, debe declararse
 * explícitamente (ORDER_ASSETS_PREFIX): si falta o no corresponde al entorno, falla cerrado. Solo en local (disco) se
 * asume `orders/`.
 */
export function resolveAssetPrefix(env: NodeJS.ProcessEnv = process.env): AssetPrefix {
  const raw = (env.ORDER_ASSETS_PREFIX ?? "").trim();
  if (raw && !isAssetPrefix(raw)) throw new StorageUnavailableError("Prefijo de almacenamiento no válido.");
  const onVercel = !!env.VERCEL || !!env.VERCEL_ENV;
  if (!raw) {
    if (onVercel || env.ORDER_ASSETS_BACKEND === "blob") throw new StorageUnavailableError("Prefijo de almacenamiento no configurado.");
    return ASSET_PREFIXES.production;
  }
  const expected = env.VERCEL_ENV === "production" ? ASSET_PREFIXES.production : onVercel ? ASSET_PREFIXES.preview : null;
  if (expected && raw !== expected) throw new StorageUnavailableError("El prefijo de almacenamiento no corresponde a este entorno.");
  return raw as AssetPrefix;
}

const SHA_KEY = /^(?:preview\/)?orders\/[a-z0-9]{8,40}\/[a-f0-9]{64}\.(png|jpg)$/;
const LEGACY_KEY = /^[a-z0-9]{8,40}\/[a-z0-9]{8,40}$/i; // C3a (orderId/assetId), solo disco local de producción
/** Clave válida; con `prefix`, además debe pertenecer a ese prefijo (Preview nunca acepta claves de producción). */
export const isAssetKey = (key: string, prefix?: AssetPrefix) =>
  prefix === undefined ? SHA_KEY.test(key) || LEGACY_KEY.test(key)
    : (SHA_KEY.test(key) && key.startsWith(prefix) && (prefix !== ASSET_PREFIXES.production || !key.startsWith(ASSET_PREFIXES.preview)))
      || (prefix === ASSET_PREFIXES.production && LEGACY_KEY.test(key));
export const assetKey = (orderId: string, sha256: string, type: string, prefix: AssetPrefix = ASSET_PREFIXES.production) => `${prefix}${orderId}/${sha256}.${type === "image/png" ? "png" : "jpg"}`;
export const orderPrefix = (orderId: string, prefix: AssetPrefix = ASSET_PREFIXES.production) => `${prefix}${orderId}/`;

/** Envuelve un adaptador: cada lectura, escritura, eliminación, listado y permiso debe quedar dentro del prefijo. */
export function scopedStorage(inner: Omit<OrderAssetStorage, "prefix">, prefix: AssetPrefix): OrderAssetStorage {
  const guard = (key: string) => { if (typeof key !== "string" || !isAssetKey(key, prefix)) throw new AssetScopeError(); return key; };
  return {
    name: inner.name, prefix,
    put: async (key, bytes, type) => inner.put(guard(key), bytes, type),
    get: async key => inner.get(guard(key)),
    ...(inner.stream ? { stream: async (key: string) => inner.stream!(guard(key)) } : {}),
    remove: async key => inner.remove(guard(key)),
    async list(p) {
      if (typeof p !== "string" || !p.startsWith(prefix)) throw new AssetScopeError();
      return (await inner.list(p)).filter(o => isAssetKey(o.key, prefix));
    },
    uploadGrant: key => inner.uploadGrant(guard(key)),
  };
}
export class StorageUnavailableError extends Error {}

export function localDiskStorage(root: string, prefix: AssetPrefix = ASSET_PREFIXES.production): OrderAssetStorage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    if (!isAssetKey(key)) throw new Error("Clave de archivo no válida.");
    const p = resolve(base, ...key.split("/"));
    if (!p.startsWith(base + sep)) throw new Error("Clave de archivo no válida.");
    return p;
  };
  async function walk(dir: string, rel: string, out: StoredObject[]) {
    let entries: import("node:fs").Dirent[];
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) await walk(join(dir, e.name), r, out);
      else if (isAssetKey(r)) { const st = await stat(join(dir, e.name)); out.push({ key: r, size: st.size, uploadedAt: st.mtime }); }
    }
  }
  return scopedStorage({
    name: "local-disk",
    async put(key, bytes) {
      const p = pathOf(key);
      await mkdir(resolve(p, ".."), { recursive: true });
      const tmp = `${p}.${randomBytes(6).toString("hex")}.tmp`;
      await writeFile(tmp, bytes, { flag: "wx" });
      await rename(tmp, p); // escritura atómica: nunca queda un archivo a medias
    },
    async get(key) { try { return await readFile(pathOf(key)); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; } },
    async remove(key) { await rm(pathOf(key), { force: true }); },
    async list(prefix) { const out: StoredObject[] = []; await walk(base, "", out); return out.filter(o => o.key.startsWith(prefix)); },
    uploadGrant() { return { mode: "server", url: "/api/public/orders/assets" }; },
  }, prefix);
}

/**
 * Adaptador configurado. ORDER_ASSETS_BACKEND=blob usa Vercel Blob privado (requiere autorización y un almacén creado);
 * por defecto, disco local aislado en ORDER_ASSETS_DIR (o `.order-assets`). En Vercel sin Blob: falla cerrado.
 */
export async function resolveOrderAssetStorage(env: NodeJS.ProcessEnv = process.env): Promise<OrderAssetStorage> {
  if (env.ORDER_ASSETS_BACKEND === "blob") {
    // C3b.2 · Solo credenciales propias del almacén privado (ORDER_BLOB_*); nunca el almacén público (BLOB_*).
    const { blobStorage } = await import("./blob-storage");
    return blobStorage(undefined, env, resolveAssetPrefix(env));
  }
  return getOrderAssetStorage(env);
}
export function getOrderAssetStorage(env: NodeJS.ProcessEnv = process.env): OrderAssetStorage {
  if (env.VERCEL) throw new StorageUnavailableError("Almacenamiento de originales no configurado para este entorno.");
  return localDiskStorage(env.ORDER_ASSETS_DIR || join(process.cwd(), ".order-assets"), resolveAssetPrefix(env));
}
