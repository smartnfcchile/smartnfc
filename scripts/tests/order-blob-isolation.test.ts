import "./helpers/test-database";
// C3b.2 Fase A · Aislamiento del almacén privado de pedidos (SIMULADO: sin red, sin almacén real, credenciales ficticias).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { blobClientFrom, blobStorage, directUploadToken, privateBlobConfig } from "../../lib/orders/blob-storage";
import { StorageUnavailableError, resolveOrderAssetStorage } from "../../lib/orders/asset-storage";
import { chunkedStream } from "../../lib/orders/stream";
import { ORDER_ASSET_LIMITS, validateOrderInput } from "../../lib/orders/rules";
import { card, img, orderBody } from "./helpers/order-fixtures";

// Valores FICTICIOS con el formato del proveedor (no son credenciales reales).
const PRIV_TOKEN = "vercel_blob_rw_PrivStore0001_" + "f".repeat(30);
const PUB_TOKEN = "vercel_blob_rw_PubStore00001_" + "e".repeat(30);
const OK = { ORDER_BLOB_STORE_ID: "store_PrivStore0001", ORDER_BLOB_READ_WRITE_TOKEN: PRIV_TOKEN, BLOB_READ_WRITE_TOKEN: PUB_TOKEN, BLOB_STORE_ID: "store_PubStore00001" } as unknown as NodeJS.ProcessEnv;
const fails = (env: Record<string, string | undefined>, re: RegExp) => {
  let err: unknown;
  try { privateBlobConfig(env as unknown as NodeJS.ProcessEnv); } catch (e) { err = e; }
  assert.ok(err instanceof StorageUnavailableError, `debe fallar cerrado: ${JSON.stringify(Object.keys(env))}`);
  assert.match((err as Error).message, re);
  assert.ok(!(err as Error).message.includes("vercel_blob_rw"), "el mensaje nunca incluye credenciales");
};

test("credenciales propias: exige ORDER_BLOB_*, coherencia token↔almacén y nunca el almacén público", () => {
  assert.deepEqual(privateBlobConfig(OK), { storeId: "store_PrivStore0001", token: PRIV_TOKEN });
  assert.equal(privateBlobConfig({ ...OK, ORDER_BLOB_STORE_ID: "privstore0001" }).storeId, "store_privstore0001", "acepta el id sin prefijo");
  fails({ BLOB_READ_WRITE_TOKEN: PUB_TOKEN, BLOB_STORE_ID: "store_PubStore00001" }, /no configurado/);
  fails({ ...OK, ORDER_BLOB_READ_WRITE_TOKEN: undefined }, /no configurado/);
  fails({ ...OK, ORDER_BLOB_STORE_ID: "" }, /no configurado/);
  fails({ ...OK, ORDER_BLOB_READ_WRITE_TOKEN: "no-es-un-token" }, /no configurado/);
  fails({ ...OK, ORDER_BLOB_STORE_ID: "store_OtroStore0001" }, /no corresponden/);
  fails({ ...OK, ORDER_BLOB_STORE_ID: "store_PubStore00001", ORDER_BLOB_READ_WRITE_TOKEN: PUB_TOKEN }, /almacén público/);
  fails({ ORDER_BLOB_STORE_ID: "store_PrivStore0001", ORDER_BLOB_READ_WRITE_TOKEN: PRIV_TOKEN, BLOB_STORE_ID: "PrivStore0001" }, /almacén público/);
  fails({ ORDER_BLOB_STORE_ID: "store_PrivStore0001", ORDER_BLOB_READ_WRITE_TOKEN: PRIV_TOKEN, BLOB_READ_WRITE_TOKEN: PRIV_TOKEN }, /almacén público/);
  assert.equal(directUploadToken(OK), PRIV_TOKEN);
  assert.throws(() => directUploadToken({ BLOB_READ_WRITE_TOKEN: PUB_TOKEN } as unknown as NodeJS.ProcessEnv), StorageUnavailableError, "permiso de subida sin fallback al público");
});

test("sin fallback: el backend blob sin ORDER_BLOB_* falla cerrado aunque existan BLOB_* y OIDC", async () => {
  await assert.rejects(resolveOrderAssetStorage({ ORDER_ASSETS_BACKEND: "blob", BLOB_READ_WRITE_TOKEN: PUB_TOKEN, BLOB_STORE_ID: "store_PubStore00001", VERCEL_OIDC_TOKEN: "oidc.ficticio" } as unknown as NodeJS.ProcessEnv), StorageUnavailableError);
  // C3b.2 (aprobado): con Blob también se exige el prefijo explícito del entorno.
  assert.equal((await resolveOrderAssetStorage({ ...OK, ORDER_ASSETS_BACKEND: "blob", ORDER_ASSETS_PREFIX: "orders/" })).name, "vercel-blob-private");
  assert.throws(() => blobStorage(undefined, { BLOB_READ_WRITE_TOKEN: PUB_TOKEN } as unknown as NodeJS.ProcessEnv), StorageUnavailableError, "valida antes de cualquier operación");
});

test("cada operación del SDK recibe el token privado explícito (nunca resuelve BLOB_* ni OIDC)", async () => {
  const calls: [string, Record<string, unknown>][] = [];
  const stream = chunkedStream(new Uint8Array([1, 2, 3]));
  const sdk = {
    put: async (_p: string, _b: unknown, o: Record<string, unknown>) => { calls.push(["put", o]); return {}; },
    get: async (_p: string, o: Record<string, unknown>) => { calls.push(["get", o]); return { statusCode: 200, stream }; },
    del: async (_p: unknown, o: Record<string, unknown>) => { calls.push(["del", o]); },
    list: async (o: Record<string, unknown>) => { calls.push(["list", o]); return { blobs: [], hasMore: false }; },
  } as unknown as Parameters<typeof blobClientFrom>[0];
  const s = blobStorage(blobClientFrom(sdk, privateBlobConfig(OK)));
  await s.put("orders/abcdefgh12/" + "a".repeat(64) + ".png", new Uint8Array([1]), "image/png");
  assert.ok(await s.stream!("orders/abcdefgh12/" + "a".repeat(64) + ".png"));
  await s.remove("orders/abcdefgh12/" + "a".repeat(64) + ".png");
  await s.list("orders/abcdefgh12/");
  assert.deepEqual(calls.map(c => c[0]), ["put", "get", "del", "list"]);
  for (const [op, o] of calls) assert.equal(o.token, PRIV_TOKEN, `${op} con token privado`);
  assert.equal(calls[0][1].access, "private"); assert.equal(calls[0][1].addRandomSuffix, false);
  assert.equal(calls[1][1].access, "private"); assert.equal(calls[1][1].useCache, false, "lectura sin caché de CDN");
  // El permiso de subida directa firma con el token privado.
  const route = readFileSync("app/api/public/orders/assets/blob/route.ts", "utf8");
  assert.match(route, /token = directUploadToken\(\)/); assert.match(route, /request, body, token,/);
  assert.doesNotMatch(readFileSync("lib/orders/blob-storage.ts", "utf8"), /process\.env\.BLOB_/, "el adaptador no lee BLOB_*");
});

test("descargas grandes en flujo continuo: original de 6 MB y exportaciones, íntegros y sin caché compartida", async () => {
  const big = new Uint8Array(6 * 1024 * 1024).map((_, i) => (i * 31) & 255);
  const parts: Uint8Array[] = [];
  for (const reader = chunkedStream(big).getReader(); ;) { const { done, value } = await reader.read(); if (done) break; assert.ok(value.length <= 256 * 1024); parts.push(value); }
  const out = Buffer.concat(parts);
  assert.equal(createHash("sha256").update(out).digest("hex"), createHash("sha256").update(big).digest("hex"), "integridad por huella");
  assert.ok(parts.length >= 24, "entregado en trozos");
  const asset = readFileSync("app/api/superadmin/orders/assets/[assetId]/route.ts", "utf8");
  assert.match(asset, /requireSuperAdmin\(\)/); assert.match(asset, /privateDownloadHeaders/); assert.doesNotMatch(asset, /new Uint8Array\(a\.bytes\)/);
  const exp = readFileSync("app/api/superadmin/orders/lines/[lineId]/export/route.ts", "utf8");
  assert.equal((exp.match(/new NextResponse\(new Uint8Array/g) ?? []).length, 0, "ninguna exportación se entrega de una vez");
  assert.match(readFileSync("lib/orders/stream.ts", "utf8"), /private, no-store/);
});

test("límites por pedido: 40 archivos distintos y 300 MB; un pedido corporativo de 20 líneas con foto y logo propios cabe", () => {
  const hex = (n: number) => createHash("sha256").update(String(n)).digest("hex");
  const corp = (bytesEach: number) => {
    const items = Array.from({ length: 20 }, (_, i) => card(`c${i}`, "retrato", `Persona Ficticia ${i}`, { logo: img(`ilogo${String(i).padStart(5, "0")}`, 900, 300), photo: img(`iphot${String(i).padStart(5, "0")}`, 1000, 1250) }));
    const images = items.flatMap((it, i) => [
      { ref: `ilogo${String(i).padStart(5, "0")}`, sha256: hex(i), type: "image/png", bytes: bytesEach, width: 900, height: 300, variant: "optimized", originalBytes: bytesEach },
      { ref: `iphot${String(i).padStart(5, "0")}`, sha256: hex(100 + i), type: "image/jpeg", bytes: bytesEach, width: 1000, height: 1250, variant: "optimized", originalBytes: bytesEach },
    ]);
    return orderBody({ items, images });
  };
  const ok = validateOrderInput(corp(2 * 1024 * 1024));
  assert.ok(ok.ok, JSON.stringify(!ok.ok && ok.errors)); assert.equal(ok.order.assets.length, 40);
  const heavy = validateOrderInput(corp(8 * 1024 * 1024));
  assert.ok(!heavy.ok && heavy.errors.some(e => /superan 300 MB/.test(e)), "40 × 8 MB supera el total");
  const tooMany = validateOrderInput({ ...corp(1024), images: Array.from({ length: ORDER_ASSET_LIMITS.files + 1 }, (_, i) => ({ ref: `x${i}` })) });
  assert.ok(!tooMany.ok && tooMany.errors.some(e => /Máximo 40 imágenes/.test(e)));
});
