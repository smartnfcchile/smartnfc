import "./helpers/test-database";
// C3b.1 · Optimización y almacenamiento de imágenes de pedidos: plan de resolución, rasgos de cabecera, validación con
// sharp, adaptador Blob privado (simulación del contrato) y metadatos declarados. Sin base de datos. Datos ficticios.
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { imageTraits, inspectImage } from "../../lib/images/image-header";
import { MIN_PRINT_DPI, effectivePrintDpi, planImages } from "../../lib/orders/image-plan";
import { verifyImage } from "../../lib/orders/verify-image";
import { blobStorage, directUploadConstraints, type BlobClient } from "../../lib/orders/blob-storage";
import { assetKey } from "../../lib/orders/asset-storage";
import { cleanDeclaredImage, validateOrderInput } from "../../lib/orders/rules";
import { card, declared, img, logoPng, orderBody, photoJpeg, sha } from "./helpers/order-fixtures";

const plan = (items: ReturnType<typeof card>[]) => planImages(items.map(i => ({ productId: i.id, options: i.options, design: i.design as never })));

test("plan: logos a 600 ppp y fotos a 300 ppp con 25 % de margen, sin ampliar", () => {
  const p = plan([card("a", "retrato", "Ana", { logo: img("ilogo00001", 4000, 1333), photo: img("iphoto0001", 4032, 3024) })]);
  const logo = p.get("ilogo00001")!, photo = p.get("iphoto0001")!;
  assert.equal(logo.targetWidth, Math.ceil((logo.printWidthMm / 25.4) * 600 * 1.25));
  assert.equal(photo.targetWidth, Math.ceil((photo.printWidthMm / 25.4) * 300 * 1.25));
  assert.ok(logo.targetWidth < 1000 && photo.targetWidth < 1300, `logo ${logo.targetWidth} px, foto ${photo.targetWidth} px`);
  const tiny = plan([card("b", "retrato", "Ana", { photo: img("iphoto0002", 200, 150) })]).get("iphoto0002")!;
  assert.equal(tiny.targetWidth, 200, "nunca se amplía");
  assert.ok(tiny.minWidth > 200 && effectivePrintDpi(tiny, 200) < MIN_PRINT_DPI, "resolución insuficiente detectable");
});

test("plan: una imagen compartida toma la mayor exigencia entre todas las líneas", () => {
  const a = card("a", "retrato", "Ana", { photo: img("iphoto0001", 4032, 3024, 1) });
  const b = card("b", "retrato", "Bruno", { photo: img("iphoto0001", 4032, 3024, 2.5) });
  const one = plan([a]).get("iphoto0001")!, both = plan([a, b]).get("iphoto0001")!;
  assert.ok(both.targetWidth > one.targetWidth && both.targetWidth === plan([b]).get("iphoto0001")!.targetWidth);
});

test("cabecera: orientación EXIF, perfil ICC, CMYK, 16 bits y transparencia", async () => {
  const rot = await photoJpeg(400, 300, { orientation: 6 });
  assert.equal(imageTraits(rot, "image/jpeg").orientation, 6);
  const icc = new Uint8Array(await sharp(await photoJpeg(64, 64)).withIccProfile("srgb").jpeg().toBuffer());
  assert.equal(imageTraits(icc, "image/jpeg").icc, true);
  const cmyk = new Uint8Array(await sharp(await photoJpeg(64, 64)).toColourspace("cmyk").jpeg().toBuffer());
  assert.equal(imageTraits(cmyk, "image/jpeg").cmyk, true);
  const deep = new Uint8Array(await sharp(await photoJpeg(64, 64)).toColourspace("rgb16").png().toBuffer());
  assert.equal(imageTraits(deep, "image/png").deep, true);
  assert.equal(imageTraits(await logoPng(300, 100), "image/png").alpha, true);
});

test("servidor (sharp): foto grande válida, orientación aplicada, archivos dañados o alterados rechazados", async () => {
  const big = await photoJpeg(4032, 3024);
  const v = await verifyImage(big, { sha256: sha(big), type: "image/jpeg" });
  assert.deepEqual([v.width, v.height, v.type], [4032, 3024, "image/jpeg"]);
  assert.ok(big.length > 1_500_000, `foto de prueba ${(big.length / 1048576).toFixed(1)} MB`);
  const rot = await photoJpeg(400, 300, { orientation: 6 });
  assert.deepEqual([(await verifyImage(rot)).width, (await verifyImage(rot)).height], [300, 400], "tamaño visible tras EXIF");
  await assert.rejects(verifyImage(big.subarray(0, big.length / 2)), /dañad/);
  await assert.rejects(verifyImage(big, { sha256: "0".repeat(64) }), /huella/);
  await assert.rejects(verifyImage(new TextEncoder().encode("no es imagen")), /PNG o JPG/);
  const logo = await logoPng(900, 300);
  assert.equal((await verifyImage(logo)).alpha, true, "transparencia conservada");
  const bomb = new Uint8Array(logo); new DataView(bomb.buffer).setUint32(16, 20000); new DataView(bomb.buffer).setUint32(20, 20000);
  assert.equal(inspectImage(bomb), null, "límite de píxeles antes de decodificar");
});

test("metadatos declarados: sin deformar, sin ampliar, firma válida", async () => {
  const p = plan([card("a", "retrato", "Ana", { photo: img("iphoto0001", 4032, 3024) })]).get("iphoto0001")!;
  const b = await photoJpeg(800, 600);
  assert.ok(cleanDeclaredImage(declared("iphoto0001", b, "image/jpeg", 800, 600, 3_000_000), p));
  assert.equal(cleanDeclaredImage(declared("iphoto0001", b, "image/jpeg", 800, 500), p), null, "proporción distinta = deformación");
  assert.equal(cleanDeclaredImage(declared("iphoto0001", b, "image/jpeg", 5000, 3750), p), null, "más grande que el original");
  assert.equal(cleanDeclaredImage({ ...declared("iphoto0001", b, "image/jpeg", 800, 600), sha256: "x" }, p), null);
});

test("pedido: imagen compartida declarada una vez; resolución insuficiente marcada", async () => {
  const logo = await logoPng(886, 295);
  const items = [card("a1", "retrato", "Ana", { logo: img("ilogo00001", 3000, 1000), photo: img("iphoto0001", 200, 150) }), card("a2", "bandasuperior", "Bruno", { logo: img("ilogo00001", 3000, 1000) })];
  const v = validateOrderInput(orderBody({ items, images: [declared("ilogo00001", logo, "image/png", 886, 295, 400_000), declared("iphoto0001", await photoJpeg(200, 150), "image/jpeg", 200, 150, 9000, "original")] }));
  assert.ok(v.ok, JSON.stringify(!v.ok && v));
  assert.equal(v.order.assets.length, 2);
  assert.equal(v.order.assets.find(a => a.ref === "iphoto0001")!.lowResolution, true);
  assert.equal(v.order.assets.find(a => a.ref === "ilogo00001")!.lowResolution, false);
  const bad = validateOrderInput(orderBody({ items, images: [{ ...declared("ilogo00001", logo, "image/png", 886, 100), ref: "ilogo00001" }] }));
  assert.ok(!bad.ok && /archivo no válido/.test(bad.errors.join(" ")));
});

test("Blob privado (simulación del contrato): acceso privado, sin sobrescribir, permiso directo acotado", async () => {
  const objects = new Map<string, { body: Uint8Array; uploadedAt: Date }>(), calls: string[] = [];
  const mock: BlobClient = {
    async put(p, body, o) { calls.push(`put ${o.access} ${o.addRandomSuffix}`); objects.set(p, { body, uploadedAt: new Date() }); },
    async get(p, o) { calls.push(`get ${o.access}`); const x = objects.get(p); return x ? { statusCode: 200, stream: new Blob([new Uint8Array(x.body)]).stream() } : null; },
    async del(p) { objects.delete(p); },
    async list({ prefix, cursor }) {
      const all = [...objects.entries()].filter(([k]) => k.startsWith(prefix)).map(([pathname, v]) => ({ pathname, size: v.body.length, uploadedAt: v.uploadedAt }));
      const start = cursor ? Number(cursor) : 0;
      return { blobs: all.slice(start, start + 1), hasMore: start + 1 < all.length, cursor: String(start + 1) };
    },
  };
  const s = blobStorage(mock);
  const logo = await logoPng(300, 100);
  const k1 = assetKey("order00001", sha(logo), "image/png"), k2 = assetKey("order00001", "b".repeat(64), "image/jpeg");
  await s.put(k1, logo, "image/png"); await s.put(k2, logo, "image/jpeg");
  assert.deepEqual(new Uint8Array((await s.get(k1))!), logo);
  assert.equal((await s.list("orders/order00001/")).length, 2, "lista paginada completa");
  await s.remove(k2);
  assert.equal(await s.get(k2), null);
  assert.ok(calls.every(c => c.includes("private")));
  assert.deepEqual(s.uploadGrant(k1), { mode: "direct", pathname: k1, handleUploadUrl: "/api/public/orders/assets/blob" });
  const c = directUploadConstraints("image/png", 1234, new Date(1_000));
  assert.deepEqual(c, { allowedContentTypes: ["image/png"], maximumSizeInBytes: 1234, validUntil: 1000, addRandomSuffix: false, allowOverwrite: false });
});
