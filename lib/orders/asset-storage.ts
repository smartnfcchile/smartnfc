// C3a · Almacenamiento de ORIGINALES de imágenes de pedidos mediante un adaptador. Nunca en la base de datos ni en
// URLs públicas: solo SUPERADMIN los lee a través de una ruta autenticada.
// Única implementación en C3a: disco local aislado (fuera de /public, ignorado por Git). No hay Blob ni servicios externos.
// En Vercel el disco no es persistente: ahí el adaptador local se NIEGA a funcionar (falla cerrado) hasta que se
// apruebe un almacenamiento productivo privado.
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { randomBytes } from "node:crypto";

export interface OrderAssetStorage {
  readonly name: string;
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  remove(key: string): Promise<void>;
}

const KEY = /^[a-z0-9]{8,40}\/[a-z0-9]{8,40}$/i;
export class StorageUnavailableError extends Error {}

export function localDiskStorage(root: string): OrderAssetStorage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    if (!KEY.test(key)) throw new Error("Clave de archivo no válida.");
    const p = resolve(base, ...key.split("/"));
    if (!p.startsWith(base + sep)) throw new Error("Clave de archivo no válida.");
    return p;
  };
  return {
    name: "local-disk",
    async put(key, bytes) {
      const p = pathOf(key);
      await mkdir(resolve(p, ".."), { recursive: true });
      const tmp = `${p}.${randomBytes(6).toString("hex")}.tmp`;
      await writeFile(tmp, bytes, { flag: "wx" });
      await rename(tmp, p); // escritura atómica: nunca queda un original a medias
    },
    async get(key) { try { return await readFile(pathOf(key)); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return null; throw e; } },
    async remove(key) { await rm(pathOf(key), { force: true }); },
  };
}

/** Adaptador configurado. ORDER_ASSETS_DIR (por defecto `.order-assets` en el proyecto). Rechaza Vercel. */
export function getOrderAssetStorage(env: NodeJS.ProcessEnv = process.env): OrderAssetStorage {
  if (env.VERCEL) throw new StorageUnavailableError("Almacenamiento de originales no configurado para este entorno.");
  return localDiskStorage(env.ORDER_ASSETS_DIR || join(process.cwd(), ".order-assets"));
}
export const assetKey = (orderId: string, assetId: string) => `${orderId}/${assetId}`;
