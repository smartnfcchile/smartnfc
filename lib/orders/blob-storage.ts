// C3b.1 · Adaptador Vercel Blob PRIVADO para imágenes de pedidos (solo servidor). PREPARADO, NO CONECTADO: no existe un
// almacén remoto creado ni autorizado; se valida contra una simulación del contrato (el cliente se inyecta en pruebas).
// - Acceso privado: los archivos no tienen URL pública; SUPERADMIN los lee por la ruta autenticada.
// - Subida directa del navegador con permiso temporal (handleUpload): ruta exacta, tipo PNG/JPG, peso máximo, sin sufijo
//   aleatorio y sin sobrescribir. El archivo queda «pendiente» hasta que el servidor lo descarga y lo valida.
import type { OrderAssetStorage, StoredObject } from "./asset-storage";

export type BlobClient = {
  put(pathname: string, body: Uint8Array, opts: { access: "private"; contentType: string; addRandomSuffix: false; allowOverwrite: boolean }): Promise<unknown>;
  get(pathname: string, opts: { access: "private"; useCache?: boolean }): Promise<{ statusCode: number; stream?: ReadableStream<Uint8Array> } | null>;
  del(pathname: string): Promise<void>;
  list(opts: { prefix: string; cursor?: string; limit?: number }): Promise<{ blobs: { pathname: string; size: number; uploadedAt: Date }[]; cursor?: string; hasMore: boolean }>;
};

async function defaultClient(): Promise<BlobClient> {
  const b = await import("@vercel/blob");
  return {
    put: (p, body, o) => b.put(p, Buffer.from(body), o),
    get: async (p, o) => (await b.get(p, o)) as { statusCode: number; stream?: ReadableStream<Uint8Array> } | null,
    del: p => b.del(p),
    list: o => b.list(o),
  };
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

export function blobStorage(client?: BlobClient): OrderAssetStorage {
  let c: Promise<BlobClient> | null = client ? Promise.resolve(client) : null;
  const cli = () => (c ??= defaultClient());
  return {
    name: "vercel-blob-private",
    async put(key, bytes, contentType) { await (await cli()).put(key, bytes, { access: "private", contentType, addRandomSuffix: false, allowOverwrite: true }); },
    async get(key) {
      const r = await (await cli()).get(key, { access: "private", useCache: false });
      return r && r.statusCode === 200 && r.stream ? readAll(r.stream) : null;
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
  };
}

/** Reglas del permiso temporal de subida directa (se usan en onBeforeGenerateToken de handleUpload). */
export const directUploadConstraints = (contentType: string, maxBytes: number, validUntil: Date) => ({
  allowedContentTypes: [contentType], maximumSizeInBytes: maxBytes, validUntil: validUntil.getTime(), addRandomSuffix: false, allowOverwrite: false,
});
