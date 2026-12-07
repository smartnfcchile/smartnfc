// C3b.1 · Adaptador Vercel Blob PRIVADO para imágenes de pedidos (solo servidor). PREPARADO, NO CONECTADO: no existe un
// almacén remoto creado ni autorizado; se valida contra una simulación del contrato (el cliente se inyecta en pruebas).
// - Acceso privado: los archivos no tienen URL pública; SUPERADMIN los lee por la ruta autenticada.
// - Subida directa del navegador con permiso temporal (handleUpload): ruta exacta, tipo PNG/JPG, peso máximo, sin sufijo
//   aleatorio y sin sobrescribir. El archivo queda «pendiente» hasta que el servidor lo descarga y lo valida.
import { ASSET_PREFIXES, StorageUnavailableError, resolveAssetPrefix, scopedStorage, type AssetPrefix, type OrderAssetStorage, type StoredObject } from "./asset-storage";

export type BlobClient = {
  put(pathname: string, body: Uint8Array, opts: { access: "private"; contentType: string; addRandomSuffix: false; allowOverwrite: boolean }): Promise<unknown>;
  get(pathname: string, opts: { access: "private"; useCache?: boolean }): Promise<{ statusCode: number; stream?: ReadableStream<Uint8Array> } | null>;
  del(pathname: string): Promise<void>;
  list(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{ blobs: { pathname: string; size: number; uploadedAt: Date }[]; cursor?: string; hasMore: boolean }>;
};

// ---------- C3b.2 Fase A · Aislamiento del almacén privado de pedidos ----------
// El proyecto ya usa un almacén PÚBLICO (BLOB_READ_WRITE_TOKEN / BLOB_STORE_ID) para tarjetas, Mascotas y Locales. Los
// pedidos usan credenciales PROPIAS y explícitas; el SDK nunca debe resolverlas desde el entorno (BLOB_* ni OIDC).
// Sin configuración válida: falla cerrado. Los mensajes nunca incluyen valores de credenciales.
export type PrivateBlobConfig = { storeId: string; token: string };
const STORE_ID = /^(?:store_)?([A-Za-z0-9]{8,64})$/;
const RW_TOKEN = /^vercel_blob_rw_([A-Za-z0-9]{8,64})_[A-Za-z0-9]{16,256}$/;
const norm = (v: string | undefined) => (v ?? "").trim();
const storeOf = (id: string) => STORE_ID.exec(id)?.[1]?.toLowerCase() ?? null;
const tokenStoreOf = (t: string) => RW_TOKEN.exec(t)?.[1]?.toLowerCase() ?? null;

/** Credenciales del almacén privado de pedidos. Lanza StorageUnavailableError si faltan, no coinciden o apuntan al público. */
export function privateBlobConfig(env: NodeJS.ProcessEnv = process.env): PrivateBlobConfig {
  const storeId = norm(env.ORDER_BLOB_STORE_ID), token = norm(env.ORDER_BLOB_READ_WRITE_TOKEN);
  const store = storeOf(storeId), tokenStore = tokenStoreOf(token);
  if (!store || !tokenStore) throw new StorageUnavailableError("Almacenamiento privado de pedidos no configurado.");
  if (store !== tokenStore) throw new StorageUnavailableError("Las credenciales del almacenamiento privado no corresponden al almacén autorizado.");
  const publicToken = norm(env.BLOB_READ_WRITE_TOKEN), publicStore = storeOf(norm(env.BLOB_STORE_ID)) ?? tokenStoreOf(publicToken);
  if (token === publicToken || store === publicStore || (publicToken && store === tokenStoreOf(publicToken)))
    throw new StorageUnavailableError("El almacenamiento de pedidos no puede ser el almacén público del proyecto.");
  return { storeId: `store_${STORE_ID.exec(storeId)![1]}`, token };
}

type BlobSdk = Pick<typeof import("@vercel/blob"), "put" | "get" | "del" | "list">;
/** Cliente con el token del almacén privado en CADA llamada (el token explícito tiene prioridad sobre OIDC y BLOB_*). */
export function blobClientFrom(sdk: BlobSdk, cfg: PrivateBlobConfig): BlobClient {
  const auth = { token: cfg.token };
  return {
    put: (p, body, o) => sdk.put(p, Buffer.from(body), { ...o, ...auth }),
    get: async (p, o) => (await sdk.get(p, { ...o, ...auth })) as { statusCode: number; stream?: ReadableStream<Uint8Array> } | null,
    del: p => sdk.del(p, auth),
    list: o => sdk.list({ ...o, ...auth }),
  };
}
async function defaultClient(cfg: PrivateBlobConfig): Promise<BlobClient> {
  return blobClientFrom(await import("@vercel/blob"), cfg);
}

const MAX_READ = 16 * 1024 * 1024;
async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const chunks: Uint8Array[] = []; let n = 0;
  for (const reader = stream.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.length;
    if (n > MAX_READ) { await reader.cancel(); throw new Error("Archivo demasiado grande."); }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export function blobStorage(client?: BlobClient, env: NodeJS.ProcessEnv = process.env, prefix?: AssetPrefix): OrderAssetStorage {
  // Sin cliente inyectado (pruebas), credenciales y prefijo se validan ANTES de cualquier operación: falla cerrado.
  const cfg = client ? null : privateBlobConfig(env);
  const scope = prefix ?? (client ? ASSET_PREFIXES.production : resolveAssetPrefix(env));
  let c: Promise<BlobClient> | null = client ? Promise.resolve(client) : null;
  const cli = () => (c ??= defaultClient(cfg!));
  return scopedStorage({
    name: "vercel-blob-private",
    async put(key, bytes, contentType) { await (await cli()).put(key, bytes, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true }); },
    async get(key) {
      const r = await (await cli()).get(key, { access: "private", useCache: false });
      return r && r.statusCode === 200 && r.stream ? readAll(r.stream) : null;
    },
    async stream(key) {
      const r = await (await cli()).get(key, { access: "private", useCache: false });
      return r && r.statusCode === 200 && r.stream ? r.stream : null;
    },
    async remove(key) { await (await cli()).del(key); },
    async list(prefix) {
      const out: StoredObject[] = [];
      let cursor: string | undefined;
      do {
        const r = await (await cli()).list({ prefix, cursor, limit: 1000 });
        out.push(...r.blobs.map(b => ({ key: b.pathname, size: b.size, uploadedAt: new Date(b.uploadedAt) })));
        cursor = r.hasMore ? r.cursor : undefined;
      } while (cursor);
      return out;
    },
    uploadGrant(key) { return { mode: "direct", pathname: key, handleUploadUrl: "/api/public/orders/assets/blob" }; },
  }, scope);
}

/** Reglas del permiso temporal de subida directa (se usan en onBeforeGenerateToken de handleUpload). */
/** Token para firmar permisos de subida directa: siempre el del almacén privado (nunca BLOB_READ_WRITE_TOKEN). */
export const directUploadToken = (env: NodeJS.ProcessEnv = process.env) => privateBlobConfig(env).token;
export const directUploadConstraints = (contentType: string, maxBytes: number, validUntil: Date) => ({
  allowedContentTypes: [contentType], maximumSizeInBytes: maxBytes, validUntil: validUntil.getTime(), addRandomSuffix: false, allowOverwrite: false,
});
