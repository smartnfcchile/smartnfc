import { mkdir, readFile, rename, rm, writeFile, readdir, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { getAuthorizedBlobHosts } from "../card-images";
import { previewLabVerified } from "./preview-lab";

// Almacenamiento de fotografías Pet mediante un adaptador. Implementaciones:
// - LocalPhotoStore: laboratorio local, aislado en PET_PHOTO_DIR (fuera del repositorio); nunca en Vercel.
// - DbPhotoStore (etapa 9.2): Preview de laboratorio, en la propia base Pet verificada (PET_PHOTO_STORE=db);
//   nunca en producción ni con Vercel Blob.
// - BlobPhotoStore: producción, en el Blob existente de SmartNFC con el mismo estándar público que Personas,
//   Locales y campañas (PET_PHOTO_STORE=blob, solo con VERCEL_ENV=production y Pet habilitado).
// put devuelve la URL que se guarda en Pet.photoUrl; list incluye esa URL para detectar huérfanos.
export interface PetPhotoStore {
  put(key: string, data: Buffer): Promise<string>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  list(): Promise<{ key: string; url: string; modifiedAt: Date }[]>;
}

export const PET_PHOTO_PREFIX = "/api/pet/photo/";
const KEY = /^[a-f0-9]{32}\.webp$/;
export const isPhotoKey = (k: unknown): k is string => typeof k === "string" && KEY.test(k);
export const newPhotoKey = () => `${randomBytes(16).toString("hex")}.webp`;
export const photoUrlForKey = (key: string) => PET_PHOTO_PREFIX + key;
export const PET_BLOB_PREFIX = "pet/photos/";
// Clave de una foto subida a partir de Pet.photoUrl (las fotos de prueba del laboratorio no tienen clave):
// ruta interna /api/pet/photo/<clave> (laboratorio) o URL pública canónica del Blob autorizado bajo pet/photos/.
export const keyFromPhotoUrl = (url: string | null | undefined, env: Record<string, string | undefined> = process.env) => {
  if (!url) return null;
  if (url.startsWith(PET_PHOTO_PREFIX)) { const k = url.slice(PET_PHOTO_PREFIX.length); return isPhotoKey(k) ? k : null; }
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.href !== url || u.username || u.password || u.port || u.search || u.hash ||
        !getAuthorizedBlobHosts(env).includes(u.hostname) || !u.pathname.startsWith("/" + PET_BLOB_PREFIX)) return null;
    const k = u.pathname.slice(PET_BLOB_PREFIX.length + 1);
    return isPhotoKey(k) ? k : null;
  } catch { return null; }
};

class LocalPhotoStore implements PetPhotoStore {
  constructor(private dir: string) {}
  private path(key: string) { if (!isPhotoKey(key)) throw new Error("Clave de foto inválida."); return join(this.dir, key); }
  async put(key: string, data: Buffer) {
    await mkdir(this.dir, { recursive: true });
    const tmp = this.path(key) + ".tmp";
    await writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await rename(tmp, this.path(key));
    return photoUrlForKey(key);
  }
  async get(key: string) { try { return await readFile(this.path(key)); } catch { return null; } }
  async delete(key: string) { await rm(this.path(key), { force: true }); }
  async list() {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    return Promise.all(names.filter(isPhotoKey).map(async key => ({ key, url: photoUrlForKey(key), modifiedAt: (await stat(join(this.dir, key))).mtime })));
  }
}

// Fotos ya optimizadas (WebP de hasta ~260 KB). Límite por objeto y cupo total del almacenamiento del Preview.
export const PHOTO_OBJECT_MAX_BYTES = 300_000;
export const PHOTO_QUOTA_DEFAULT_MB = 200, PHOTO_QUOTA_MAX_MB = 400;
const photoQuotaBytes = (env: Record<string, string | undefined>) => {
  const mb = Number(env.PET_PHOTO_QUOTA_MB ?? PHOTO_QUOTA_DEFAULT_MB);
  return Math.min(Number.isInteger(mb) && mb >= 1 ? mb : PHOTO_QUOTA_DEFAULT_MB, PHOTO_QUOTA_MAX_MB) * 1024 * 1024;
};

export class DbPhotoStore implements PetPhotoStore {
  constructor(private env: Record<string, string | undefined> = process.env, private db?: PrismaClient) {}
  // Antes de cada operación: base Pet verificada en vivo. Falla cerrada.
  private async client() {
    const r = await previewLabVerified(this.env, this.db);
    if (!r.ok) throw new Error("Almacenamiento de fotos no disponible.");
    return this.db ?? (await import("../prisma")).prisma;
  }
  async put(key: string, data: Buffer) {
    if (!isPhotoKey(key)) throw new Error("Clave de foto inválida.");
    const { PetError } = await import("./repo");
    if (data.length > PHOTO_OBJECT_MAX_BYTES) throw new PetError("La foto procesada supera el tamaño permitido.");
    const db = await this.client();
    const quota = photoQuotaBytes(this.env);
    await db.$transaction(async tx => {
      // Serializa las cargas para que el cupo total no se supere con cargas concurrentes.
      await tx.$queryRaw`SELECT 1 AS ok FROM pg_advisory_xact_lock(hashtext('smartnfc-pet-photo-quota'))`;
      const used = (await tx.petPhotoObject.aggregate({ _sum: { size: true } }))._sum.size ?? 0;
      if (used + data.length > quota) throw new PetError("Se alcanzó el límite de almacenamiento de fotos del laboratorio.");
      await tx.petPhotoObject.create({ data: { key, data: new Uint8Array(data), size: data.length } });
    });
    return photoUrlForKey(key);
  }
  async get(key: string) {
    if (!isPhotoKey(key)) return null;
    const row = await (await this.client()).petPhotoObject.findUnique({ where: { key }, select: { data: true } });
    return row ? Buffer.from(row.data) : null;
  }
  async delete(key: string) {
    if (!isPhotoKey(key)) return;
    await (await this.client()).petPhotoObject.deleteMany({ where: { key } });
  }
  async list() {
    return (await (await this.client()).petPhotoObject.findMany({ select: { key: true, createdAt: true } })).map(r => ({ key: r.key, url: photoUrlForKey(r.key), modifiedAt: r.createdAt }));
  }
  async usage() {
    const a = await (await this.client()).petPhotoObject.aggregate({ _sum: { size: true }, _count: true });
    return { bytes: a._sum.size ?? 0, objects: a._count, quotaBytes: photoQuotaBytes(this.env) };
  }
}

// Mismo estándar que Locales y campañas (lib/local/brand-upload.ts, lib/soluciones/campaign-image.ts):
// - Blob existente con access "public", BLOB_READ_WRITE_TOKEN explícito (sin OIDC) y nombre decidido por el servidor;
// - la URL devuelta se valida contra el host autorizado (getAuthorizedBlobHosts, el mismo de Personas) y la ruta exacta.
// Propio de Pet: prefijo pet/photos/ con clave aleatoria de 128 bits (sin identificadores del tutor en la URL), caché
// corta (60 s) para que una foto retirada deje de servirse pronto, y borrado del archivo al reemplazarla o quitarla.
type BlobSdk = Pick<typeof import("@vercel/blob"), "put" | "del" | "list">;
export const validBlobToken = (t: string | undefined) => !!t && /^vercel_blob_rw_[A-Za-z0-9]+_[A-Za-z0-9]+$/.test(t.trim());
export class BlobPhotoStore implements PetPhotoStore {
  constructor(private token: string, private env: Record<string, string | undefined> = process.env,
    private sdk?: BlobSdk, private fetcher: typeof fetch = fetch) {}
  private async blob() { return this.sdk ?? await import("@vercel/blob"); }
  private path(key: string) { if (!isPhotoKey(key)) throw new Error("Clave de foto inválida."); return PET_BLOB_PREFIX + key; }
  async put(key: string, data: Buffer) {
    const path = this.path(key);
    const { PetError } = await import("./repo");
    if (data.length > PHOTO_OBJECT_MAX_BYTES) throw new PetError("La foto procesada supera el tamaño permitido.");
    const result = await (await this.blob()).put(path, data, { access: "public", token: this.token, contentType: "image/webp",
      addRandomSuffix: false, allowOverwrite: false, cacheControlMaxAge: 60 });
    if (keyFromPhotoUrl(result.url, this.env) !== key) {
      await this.delete(key).catch(() => undefined);
      throw new Error("URL de almacenamiento inesperada.");
    }
    return result.url;
  }
  // Las fotos se sirven directamente desde su URL pública; get solo se usa en verificaciones de soporte.
  async get(key: string) {
    const [host] = getAuthorizedBlobHosts({ BLOB_READ_WRITE_TOKEN: this.token });
    if (!host || !isPhotoKey(key)) return null;
    const r = await this.fetcher(`https://${host}/${this.path(key)}`, { cache: "no-store" });
    return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
  }
  async delete(key: string) {
    if (!isPhotoKey(key)) return;
    await (await this.blob()).del(this.path(key), { token: this.token });
  }
  // Solo el prefijo Pet: nunca enumera ni toca archivos de Personas, Locales ni campañas.
  async list() {
    const sdk = await this.blob(), out: { key: string; url: string; modifiedAt: Date }[] = [];
    let cursor: string | undefined;
    do {
      const page = await sdk.list({ prefix: PET_BLOB_PREFIX, cursor, limit: 1000, token: this.token });
      for (const b of page.blobs) {
        const key = keyFromPhotoUrl(b.url, this.env);
        if (key && b.pathname === PET_BLOB_PREFIX + key) out.push({ key, url: b.url, modifiedAt: new Date(b.uploadedAt) });
      }
      cursor = page.hasMore ? page.cursor : undefined;
    } while (cursor);
    return out;
  }
}

let override: PetPhotoStore | null = null;
export const setPetPhotoStoreForTests = (s: PetPhotoStore | null) => { override = s; };

// null = almacenamiento no disponible (falla cerrada: el panel oculta la carga).
// - PET_PHOTO_STORE=blob: solo producción, con Pet habilitado y BLOB_READ_WRITE_TOKEN válido.
// - PET_PHOTO_STORE=db: solo el Preview de laboratorio (nunca producción); cada operación verifica la base Pet.
// - Si no, local con PET_PHOTO_DIR absoluto y fuera de Vercel.
export function petPhotoStore(env: Record<string, string | undefined> = process.env): PetPhotoStore | null {
  if (override) return override;
  if (env.PET_PHOTO_STORE === "blob")
    return env.VERCEL_ENV === "production" && env.PET_ENABLED === "1" && validBlobToken(env.BLOB_READ_WRITE_TOKEN) ? new BlobPhotoStore(env.BLOB_READ_WRITE_TOKEN!.trim(), env) : null;
  if (env.PET_PHOTO_STORE === "db") return env.VERCEL_ENV === "preview" && env.PET_ENABLED === "1" ? new DbPhotoStore(env) : null;
  const dir = env.PET_PHOTO_DIR;
  if (env.VERCEL === "1" || env.VERCEL_ENV || !dir || !isAbsolute(dir)) return null;
  return new LocalPhotoStore(dir);
}
