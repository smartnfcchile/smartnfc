import { selectDisposableDatabase } from "./helpers/test-database";
// C3a/C3b.1 · Pedidos públicos en PostgreSQL DESECHABLE (loopback, nombre con "c3a_disposable"). Sin C3A_TEST_DATABASE_URL
// la suite se omite. Nunca Neon. Datos ficticios. Archivos en carpeta temporal (adaptador local) y Blob SIMULADO.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { card, declared, img, logoPng, orderBody, photoJpeg, sha } from "./helpers/order-fixtures";

const URL_DB = process.env.C3A_TEST_DATABASE_URL;
const SKIP = !URL_DB;
if (URL_DB) selectDisposableDatabase(URL_DB, { requireNameIncludes: "c3a_disposable" });

type Svc = typeof import("../../lib/orders/service");
type Storage = import("../../lib/orders/asset-storage").OrderAssetStorage;
let svc: Svc, rules: typeof import("../../lib/orders/rules"), prisma: import("@prisma/client").PrismaClient;
let storage: Storage, dir = "", admin = "";
let LOGO: Uint8Array, PHOTO: Uint8Array, TINY: Uint8Array;
const key = () => randomBytes(18).toString("base64url");
const fileOf = (k: string) => join(dir, ...k.split("/"));
const status = (...n: number[]) => (e: { status?: number }) => n.includes(e.status ?? 0);

/** Pedido con logo compartido por dos líneas, foto y una foto de baja resolución. */
const body = (over: Record<string, unknown> = {}) => orderBody({
  idempotencyKey: key(),
  items: [
    card("a1", "retrato", "Ana", { logo: img("ilogo00001", 3000, 1000), photo: img("iphoto0001", 4032, 3024) }),
    card("a2", "bandasuperior", "Bruno", { logo: img("ilogo00001", 3000, 1000) }),
    card("a3", "retrato", "Carla", { photo: img("itiny00001", 200, 150) }),
  ],
  images: [declared("ilogo00001", LOGO, "image/png", 886, 295, 400_000), declared("iphoto0001", PHOTO, "image/jpeg", 600, 450, 3_500_000), declared("itiny00001", TINY, "image/jpeg", 200, 150, TINY.length, "original")],
  ...over,
});
const prepared = (over: Record<string, unknown> = {}) => { const v = rules.validateOrderInput(body(over)); assert.ok(v.ok, JSON.stringify(!v.ok && v)); return v.order; };

before(async () => {
  if (SKIP) return;
  svc = await import("../../lib/orders/service");
  rules = await import("../../lib/orders/rules");
  ({ prisma } = await import("../../lib/prisma"));
  const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("select current_database() db");
  assert.match(db, /c3a_disposable/);
  dir = await mkdtemp(join(tmpdir(), "c3a-db-assets-"));
  storage = (await import("../../lib/orders/asset-storage")).localDiskStorage(dir);
  [LOGO, PHOTO, TINY] = await Promise.all([logoPng(886, 295), photoJpeg(600, 450), photoJpeg(200, 150)]);
  const company = await prisma.company.create({ data: { name: "Empresa ficticia C3a" } });
  admin = (await prisma.user.create({ data: { email: `admin.${key()}@ficticio.invalid`.toLowerCase(), name: "Superadmin ficticio", role: "SUPERADMIN", companyId: company.id } })).id;
});
after(async () => { if (!SKIP) { await prisma.$disconnect(); await rm(dir, { recursive: true, force: true }); } });

test("numeración única y correlativa bajo concurrencia (25 pedidos simultáneos)", { skip: SKIP }, async () => {
  const before = (await prisma.publicOrderCounter.findUnique({ where: { year: rules.orderYear(new Date()) } }))?.last ?? 0;
  const out = await Promise.all(Array.from({ length: 25 }, () => svc.createOrder(prepared({ images: [] }), storage)));
  const seqs = out.map(o => Number(o.number.split("-")[2])).sort((a, b) => a - b);
  assert.equal(new Set(out.map(o => o.number)).size, 25);
  assert.deepEqual(seqs, Array.from({ length: 25 }, (_, i) => before + i + 1), "sin huecos ni repetidos");
});

test("idempotencia y deduplicación: una subida por archivo distinto, reanudación con nuevo permiso", { skip: SKIP }, async () => {
  const p = prepared();
  const all = await Promise.all(Array.from({ length: 5 }, () => svc.createOrder(p, storage)));
  assert.equal(new Set(all.map(o => o.number)).size, 1);
  assert.equal(await prisma.publicOrder.count({ where: { idempotencyKey: p.input.idempotencyKey } }), 1);
  const first = all.find(o => !o.duplicate)!;
  assert.equal(first.uploads.length, 3, "logo compartido por dos líneas: una sola subida");
  assert.ok(first.uploads.every(u => u.grant.mode === "server"));
  const again = await svc.createOrder(p, storage);
  assert.ok(again.duplicate && again.uploadToken && again.uploads.length === 3);
});

test("recepción: validación con sharp, huella, dimensiones; archivo compartido guardado una vez; baja resolución bloquea", { skip: SKIP }, async () => {
  const c = await svc.createOrder(prepared(), storage);
  const t = c.uploadToken!;
  await assert.rejects(svc.receiveAsset(storage, c.number, "x".repeat(32), sha(LOGO), LOGO), status(403));
  await assert.rejects(svc.receiveAsset(storage, c.number, t, sha(LOGO), PHOTO), status(415, 422), "contenido distinto al declarado");
  await assert.rejects(svc.receiveAsset(storage, c.number, t, sha(PHOTO), PHOTO.subarray(0, PHOTO.length - 500)), status(422), "archivo truncado = huella distinta");
  const other = await photoJpeg(600, 451);
  await assert.rejects(svc.receiveAsset(storage, c.number, t, sha(other), other), status(404), "archivo no esperado");
  const r = await svc.receiveAsset(storage, c.number, t, sha(LOGO), LOGO);
  assert.equal(r.duplicate, false);
  assert.equal((await svc.receiveAsset(storage, c.number, t, sha(LOGO), LOGO)).duplicate, true, "idempotente");
  await svc.receiveAsset(storage, c.number, t, sha(PHOTO), PHOTO);
  await svc.receiveAsset(storage, c.number, t, sha(TINY), TINY);
  const o = (await svc.getOrder((await prisma.publicOrder.findUniqueOrThrow({ where: { number: c.number } })).id))!;
  assert.ok(o.assets.every(a => a.status === "RECEIVED" && a.storageKey && existsSync(fileOf(a.storageKey))));
  assert.equal(new Set(o.assets.map(a => a.storageKey)).size, 3);
  const logo = o.assets.find(a => a.ref === "ilogo00001")!, tiny = o.assets.find(a => a.ref === "itiny00001")!;
  assert.ok(logo.effectiveDpi! >= 600 && !logo.lowResolution, `logo ${logo.effectiveDpi} ppp`);
  assert.ok(tiny.lowResolution && tiny.effectiveDpi! < 300, `foto pequeña ${tiny.effectiveDpi} ppp`);
  assert.equal(o.uploadTokenHash, null, "permiso revocado al completar");
  assert.match(svc.blockersOf(o).join(" "), /resolución bajo 300 ppp/);
  await svc.acceptLowResolution(admin, tiny.id);
  assert.doesNotMatch(svc.blockersOf((await svc.getOrder(o.id))!).join(" "), /resolución/);
  const sum = await svc.storageSummary(o.id);
  assert.equal(sum.files, 3); assert.equal(sum.uses, 3);
  assert.equal(sum.originalBytes, 400_000 + 3_500_000 + TINY.length);
  assert.ok(sum.savedPct > 80, `ahorro ${sum.savedPct} %`);
});

test("subida directa (Blob simulado): validar antes de aceptar; archivo inválido se elimina", { skip: SKIP }, async () => {
  const { blobStorage } = await import("../../lib/orders/blob-storage");
  const objects = new Map<string, Uint8Array>();
  const blob = blobStorage({
    async put(p, b) { objects.set(p, b); },
    async get(p) { const b = objects.get(p); return b ? { statusCode: 200, stream: new Blob([new Uint8Array(b)]).stream() } : null; },
    async del(p) { objects.delete(p); },
    async list({ prefix }) { return { blobs: [...objects.keys()].filter(k => k.startsWith(prefix)).map(pathname => ({ pathname, size: objects.get(pathname)!.length, uploadedAt: new Date() })), hasMore: false }; },
  });
  const c = await svc.createOrder(prepared(), blob);
  assert.ok(c.uploads.every(u => u.grant.mode === "direct"));
  const logoUp = c.uploads.find(u => u.sha256 === sha(LOGO))!;
  const path = (logoUp.grant as { pathname: string }).pathname;
  const target = await svc.directUploadTarget(c.number, c.uploadToken!, path);
  assert.equal(target.contentType, "image/png"); assert.equal(target.maxBytes, LOGO.length);
  await assert.rejects(svc.directUploadTarget(c.number, c.uploadToken!, path.replace(/[a-f0-9]{64}/, "c".repeat(64))), status(404), "solo rutas esperadas");
  await assert.rejects(svc.completeDirectUpload(blob, c.number, c.uploadToken!, sha(LOGO)), status(409), "aún no llega");
  objects.set(path, PHOTO); // contenido distinto al declarado
  await assert.rejects(svc.completeDirectUpload(blob, c.number, c.uploadToken!, sha(LOGO)), status(415, 422));
  assert.equal(objects.has(path), false, "el archivo inválido se descarta");
  objects.set(path, LOGO);
  assert.equal((await svc.completeDirectUpload(blob, c.number, c.uploadToken!, sha(LOGO))).duplicate, false);
  assert.equal((await svc.completeDirectUpload(blob, c.number, c.uploadToken!, sha(LOGO))).duplicate, true);
});

test("huérfanos: solo archivos sin uso y fuera de una subida activa", { skip: SKIP }, async () => {
  const stray = `orders/strayorder01/${"d".repeat(64)}.png`;
  await storage.put(stray, LOGO, "image/png");
  const old = new Date(Date.now() - 72 * 3600_000);
  await utimes(fileOf(stray), old, old);
  const active = await svc.createOrder(prepared(), storage); // subida activa: su archivo aún no está registrado
  const o = await prisma.publicOrder.findUniqueOrThrow({ where: { number: active.number } });
  const pendingKey = `orders/${o.id}/${sha(PHOTO)}.jpg`;
  await storage.put(pendingKey, PHOTO, "image/jpeg"); await utimes(fileOf(pendingKey), old, old);
  const orphans = (await svc.findOrphanObjects(storage)).map(x => x.key);
  assert.deepEqual(orphans, [stray]);
  assert.deepEqual(await svc.deleteOrphanObjects(storage), [stray]);
  assert.ok(!existsSync(fileOf(stray)) && existsSync(fileOf(pendingKey)), "no borra subidas activas ni archivos usados");
});

test("estados separados: confirmar no paga; fabricar exige pago, archivos, QR definitivo y revisión humana", { skip: SKIP }, async () => {
  const c = await svc.createOrder(prepared({ items: [orderBody().items[2]], images: [] }), storage);
  const o = (await prisma.publicOrder.findUnique({ where: { number: c.number }, include: { lines: true } }))!;
  await svc.changeOrderStatus(admin, o.id, "CONFIRMED");
  assert.equal((await svc.getOrder(o.id))!.paymentStatus, "PENDING");
  await assert.rejects(svc.changeOrderStatus(admin, o.id, "COMPLETED"), /entregado/);
  await assert.rejects(svc.changeProduction(admin, o.id, "IN_PRODUCTION"), /pago no está confirmado/);
  await svc.reviewLineDesign(admin, o.lines[0].id, "APPROVED");
  await prisma.publicOrder.update({ where: { id: o.id }, data: { paymentStatus: "PAID" } }); // simulación (C3b posterior)
  await assert.rejects(svc.changeProduction(admin, o.id, "IN_PRODUCTION"), /QR de muestra/);
  await prisma.publicOrderLine.update({ where: { id: o.lines[0].id }, data: { profileCardId: "perfil-ficticio" } });
  await svc.changeProduction(admin, o.id, "IN_PRODUCTION");
  assert.equal((await svc.getOrder(o.id))!.productionStatus, "IN_PRODUCTION");
});

test("conservación: purga pedidos ficticios vencidos y sus archivos, nunca uno en fabricación", { skip: SKIP }, async () => {
  const far = new Date(Date.now() + 400 * 86400_000);
  const inProd = await prisma.publicOrder.count({ where: { productionStatus: "IN_PRODUCTION" } });
  const files = await prisma.publicOrderAsset.findMany({ where: { storageKey: { not: null }, order: { productionStatus: "NOT_STARTED" } }, select: { storageKey: true } });
  assert.ok(files.length > 0);
  assert.ok((await svc.purgeExpiredOrders(storage, far)) > 0);
  assert.equal(await prisma.publicOrder.count(), inProd);
  assert.ok(files.every(f => !existsSync(fileOf(f.storageKey!))));
});

test("L3 · pedido mixto tarjeta + soportes: líneas y precios del servidor, logo compartido una vez, soporte sin fabricar", { skip: SKIP }, async () => {
  const sup = (k: string, id: string, quantity: number, plantilla: string) => ({ key: k, id, quantity, options: { plantilla, orientacion: "vertical" }, design: { business: "Café Ficticio", images: { logo: img("ilogo00001", 3000, 1000) } } });
  const p = prepared({ items: [card("a1", "retrato", "Ana", { logo: img("ilogo00001", 3000, 1000) }), sup("m1", "LOCAL_MINI", 3, "resenas-premium"), sup("m2", "LOCAL_MINI", 2, "carta-minimal"), sup("x1", "LOCAL_XL", 1, "redes-moderno")], images: [declared("ilogo00001", LOGO, "image/png", 886, 295, 400_000)] });
  const points = await prisma.localTouchpoint.count();
  const c = await svc.createOrder(p, storage);
  await svc.receiveAsset(storage, c.number, c.uploadToken!, sha(LOGO), LOGO);
  const o = (await prisma.publicOrder.findUnique({ where: { number: c.number }, include: { lines: { orderBy: { position: "asc" } }, assets: true } }))!;
  assert.deepEqual(o.lines.map(l => [l.productId, l.quantity, l.designReview]), [["CARD", 1, "PENDING"], ["LOCAL_MINI", 3, "PENDING"], ["LOCAL_MINI", 2, "PENDING"], ["LOCAL_XL", 1, "PENDING"]]);
  const { PACK_5_MINI_CLP } = await import("../../lib/commercial/public-offers");
  assert.equal(o.lines.filter(l => l.productId === "LOCAL_MINI").reduce((a, l) => a + l.subtotalClp, 0), PACK_5_MINI_CLP, "Pack 5 sobre dos diseños distintos");
  assert.equal(o.assets.length, 1, "logo compartido por tarjeta y soportes: un archivo");
  assert.deepEqual((o.lines[3].design as { business?: string }).business, "Café Ficticio");
  for (const l of o.lines) await svc.reviewLineDesign(admin, l.id, "APPROVED");
  await svc.changeOrderStatus(admin, o.id, "CONFIRMED");
  await prisma.publicOrder.update({ where: { id: o.id }, data: { paymentStatus: "PAID" } }); // simulación (C3b posterior)
  await prisma.publicOrderLine.update({ where: { id: o.lines[0].id }, data: { profileCardId: "perfil-ficticio" } });
  const b = svc.blockersOf((await svc.getOrder(o.id))!).join(" ");
  assert.match(b, /especificaciones industriales sin confirmar/);
  assert.match(b, /Soporte 2: QR de muestra; falta crear o vincular el Punto Inteligente/);
  assert.doesNotMatch(b, /Tarjeta 1/, "la tarjeta ya cumple; solo bloquean los soportes");
  await assert.rejects(svc.changeProduction(admin, o.id, "IN_PRODUCTION"), /Punto Inteligente/);
  assert.equal(await prisma.localTouchpoint.count(), points, "comprar soportes no crea puntos ni activa licencias");
});
