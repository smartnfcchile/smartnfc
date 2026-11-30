import { mkdir, readFile, rename, rm, writeFile, readdir, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";

// Almacenamiento de fotografías Pet mediante un adaptador. La única implementación actual es local y aislada
// (PET_PHOTO_DIR, fuera del repositorio). No hay almacenamiento externo ni productivo: en Vercel no está
// disponible y las cargas se rechazan. Un adaptador futuro (p. ej. Blob privado) debe respetar esta interfaz.
export interface PetPhotoStore {
  put(key: string, data: Buffer): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  list(): Promise<{ key: string; modifiedAt: Date }[]>;
}

export const PET_PHOTO_PREFIX = "/api/pet/photo/";
const KEY = /^[a-f0-9]{32}\.webp$/;
export const isPhotoKey = (k: unknown): k is string => typeof k === "string" && KEY.test(k);
export const newPhotoKey = () => `${randomBytes(16).toString("hex")}.webp`;
export const photoUrlForKey = (key: string) => PET_PHOTO_PREFIX + key;
// Clave de una foto subida a partir de Pet.photoUrl (las fotos de prueba del laboratorio no tienen clave).
export const keyFromPhotoUrl = (url: string | null | undefined) => {
  const k = url?.startsWith(PET_PHOTO_PREFIX) ? url.slice(PET_PHOTO_PREFIX.length) : null;
  return isPhotoKey(k) ? k : null;
};

class LocalPhotoStore implements PetPhotoStore {
  constructor(private dir: string) {}
  private path(key: string) { if (!isPhotoKey(key)) throw new Error("Clave de foto inválida."); return join(this.dir, key); }
  async put(key: string, data: Buffer) {
    await mkdir(this.dir, { recursive: true });
    const tmp = this.path(key) + ".tmp";
    await writeFile(tmp, data, { mode: 0o600, flag: "wx" });
    await rename(tmp, this.path(key));
  }
  async get(key: string) { try { return await readFile(this.path(key)); } catch { return null; } }
  async delete(key: string) { await rm(this.path(key), { force: true }); }
  async list() {
    const names = await readdir(this.dir).catch(() => [] as string[]);
    return Promise.all(names.filter(isPhotoKey).map(async key => ({ key, modifiedAt: (await stat(join(this.dir, key))).mtime })));
  }
}

let override: PetPhotoStore | null = null;
export const setPetPhotoStoreForTests = (s: PetPhotoStore | null) => { override = s; };

// null = almacenamiento no disponible (sin PET_PHOTO_DIR absoluto o en Vercel).
export function petPhotoStore(env: Record<string, string | undefined> = process.env): PetPhotoStore | null {
  if (override) return override;
  const dir = env.PET_PHOTO_DIR;
  if (env.VERCEL === "1" || env.VERCEL_ENV || !dir || !isAbsolute(dir)) return null;
  return new LocalPhotoStore(dir);
}
