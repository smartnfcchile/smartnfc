import "./helpers/test-database";
// C3b.2 · Prefijo por entorno (SIMULADO: almacén en memoria, credenciales ficticias, sin red).
// Preview (`preview/orders/`) no puede leer, modificar, listar ni eliminar archivos de producción (`orders/`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ASSET_PREFIXES, AssetScopeError, StorageUnavailableError, assetKey, resolveAssetPrefix, resolveOrderAssetStorage } from "../../lib/orders/asset-storage";
import { blobStorage, type BlobClient } from "../../lib/orders/blob-storage";
import { chunkedStream } from "../../lib/orders/stream";

const env = (v: Record<string, string>) => v as unknown as NodeJS.ProcessEnv;
const SHA = "c".repeat(64);
const PROD_KEY = assetKey("order00001", SHA, "image/png", "orders/");
const PREV_KEY = assetKey("order00001", SHA, "image/png", "preview/orders/");

/** Almacén Blob simulado compartido por ambos entornos (un único almacén `smartnfc-orders`). */
function sharedStore() {
  const files = new Map<string, Uint8Array>([[PROD_KEY, new Uint8Array([9, 9, 9])]]);
  const client: BlobClient = {
    async put(p, body) { files.set(p, body); return {}; },
    async get(p) { const b = files.get(p); return b ? { statusCode: 200, stream: chunkedStream(b) } : null; },
    async del(p) { files.delete(p); },
    async list({ prefix }) { return { blobs: [...files.keys()].filter(k => k.startsWith(prefix)).map(k => ({ pathname: k, size: files.get(k)!.length, uploadedAt: new Date(0) })), hasMore: false }; },
  };
  return { files, client };
}

test("prefijo validado en servidor: producción exige orders/, Preview exige preview/orders/; si falta o no corresponde, falla cerrado", () => {
  assert.equal(resolveAssetPrefix(env({ VERCEL: "1", VERCEL_ENV: "production", ORDER_ASSETS_PREFIX: "orders/" })), "orders/");
  assert.equal(resolveAssetPrefix(env({ VERCEL: "1", VERCEL_ENV: "preview", ORDER_ASSETS_PREFIX: "preview/orders/" })), "preview/orders/");
  assert.equal(resolveAssetPrefix(env({})), "orders/", "solo en local (disco) se asume orders/");
  const bad: Record<string, string>[] = [
    { VERCEL: "1", VERCEL_ENV: "preview", ORDER_ASSETS_PREFIX: "orders/" },          // Preview con prefijo de producción
    { VERCEL: "1", VERCEL_ENV: "development", ORDER_ASSETS_PREFIX: "orders/" },
    { VERCEL: "1", VERCEL_ENV: "production", ORDER_ASSETS_PREFIX: "preview/orders/" },
    { VERCEL: "1", VERCEL_ENV: "preview" },                                          // falta
    { VERCEL: "1", VERCEL_ENV: "production" },
    { ORDER_ASSETS_BACKEND: "blob" },                                                // Blob sin prefijo, fuera de Vercel
    { ORDER_ASSETS_PREFIX: "../orders/" }, { ORDER_ASSETS_PREFIX: "orders" }, { ORDER_ASSETS_PREFIX: "otro/" },
  ];
  for (const b of bad) assert.throws(() => resolveAssetPrefix(env(b)), StorageUnavailableError, JSON.stringify(b));
});

test("Preview no puede leer, modificar, listar ni eliminar archivos de producción a través del adaptador", async () => {
  const { files, client } = sharedStore();
  const preview = blobStorage(client, env({}), "preview/orders/");
  const scope = (p: Promise<unknown>) => assert.rejects(p, AssetScopeError);
  await scope(preview.get(PROD_KEY));
  await scope(preview.stream!(PROD_KEY));
  await scope(preview.put(PROD_KEY, new Uint8Array([1]), "image/png"));
  await scope(preview.remove(PROD_KEY));
  await scope(preview.list("orders/"));
  await scope(preview.list(""));
  assert.throws(() => preview.uploadGrant(PROD_KEY), AssetScopeError);
  for (const evil of ["preview/orders/../orders/order00001/" + SHA + ".png", "preview/orders/order00001/x.png", "/orders/order00001/" + SHA + ".png"]) await scope(preview.get(evil));
  assert.deepEqual([...files.get(PROD_KEY)!], [9, 9, 9], "el archivo de producción no cambió");
  // Dentro de su prefijo, Preview funciona y solo ve lo suyo.
  await preview.put(PREV_KEY, new Uint8Array([1, 2]), "image/png");
  assert.deepEqual((await preview.list("preview/orders/")).map(o => o.key), [PREV_KEY]);
  // Producción tampoco alcanza el espacio de Preview (no lo lista ni lo borra como propio).
  const prod = blobStorage(client, env({}), "orders/");
  assert.deepEqual((await prod.list("orders/")).map(o => o.key), [PROD_KEY]);
  await assert.rejects(prod.remove(PREV_KEY), AssetScopeError);
  await preview.remove(PREV_KEY);
  assert.deepEqual([...files.keys()], [PROD_KEY]);
});

test("configuración real: Preview sin prefijo o con el de producción falla antes de crear el adaptador", async () => {
  const creds = { ORDER_ASSETS_BACKEND: "blob", ORDER_BLOB_STORE_ID: "store_PrivStore0001", ORDER_BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_PrivStore0001_" + "f".repeat(30), VERCEL: "1", VERCEL_ENV: "preview" };
  await assert.rejects(resolveOrderAssetStorage(env(creds)), StorageUnavailableError);
  await assert.rejects(resolveOrderAssetStorage(env({ ...creds, ORDER_ASSETS_PREFIX: "orders/" })), StorageUnavailableError);
  assert.equal((await resolveOrderAssetStorage(env({ ...creds, ORDER_ASSETS_PREFIX: "preview/orders/" }))).prefix, "preview/orders/");
  assert.throws(() => blobStorage(undefined, env(creds)), StorageUnavailableError, "blobStorage sin prefijo explícito tampoco opera");
  // Disco en Vercel: sigue fallando cerrado (sin almacenamiento persistente).
  await assert.rejects(resolveOrderAssetStorage(env({ VERCEL: "1", VERCEL_ENV: "preview", ORDER_ASSETS_PREFIX: "preview/orders/" })), StorageUnavailableError);
});

test("permisos de subida y limpieza: rutas fuera del prefijo rechazadas; limpieza general de huérfanos solo en producción", async () => {
  const { directUploadTarget } = await import("../../lib/orders/service");
  // La ruta de producción se rechaza antes de consultar la base (400), con el prefijo de Preview.
  await assert.rejects(directUploadTarget("SNFC-2026-000001", "t".repeat(32), PROD_KEY, new Date(), "preview/orders/"), (e: Error & { status?: number }) => e.status === 400);
  const { findOrphanObjects, deleteOrphanObjects } = await import("../../lib/orders/service");
  const preview = blobStorage(sharedStore().client, env({}), "preview/orders/");
  await assert.rejects(findOrphanObjects(preview), /deshabilitada fuera de producción/);
  await assert.rejects(deleteOrphanObjects(preview), /deshabilitada fuera de producción/);
  assert.equal(ASSET_PREFIXES.preview, "preview/orders/");
  // Credenciales: el adaptador no lee BLOB_* ni OIDC; la ruta de subida resuelve token y prefijo antes de firmar.
  const route = readFileSync("app/api/public/orders/assets/blob/route.ts", "utf8");
  assert.match(route, /token = directUploadToken\(\); prefix = resolveAssetPrefix\(\)/);
  assert.match(route, /directUploadTarget\(p\.number!, p\.token!, pathname, new Date\(\), prefix\)/);
  for (const f of ["lib/orders/blob-storage.ts", "lib/orders/asset-storage.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /process\.env\.(BLOB_|VERCEL_OIDC)/, f);
  // Rutas de almacenamiento público existentes: sin cambios en este bloque.
  for (const f of ["app/api/blob/upload/route.ts", "lib/card-images.ts"]) assert.doesNotMatch(readFileSync(f, "utf8"), /ORDER_ASSETS_PREFIX|ORDER_BLOB_/, f);
});
