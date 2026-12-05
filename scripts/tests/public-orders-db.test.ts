import { selectDisposableDatabase } from "./helpers/test-database";
// C3a · Pedidos públicos en PostgreSQL DESECHABLE (loopback, nombre con "c3a_disposable"). Sin C3A_TEST_DATABASE_URL la
// suite se omite. Nunca Neon. Datos ficticios. Originales en una carpeta temporal (adaptador local aislado).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { orderBody, png } from "./public-orders.test";

const URL_DB = process.env.C3A_TEST_DATABASE_URL;
const SKIP = !URL_DB;
if (URL_DB) selectDisposableDatabase(URL_DB, { requireNameIncludes: "c3a_disposable" });

type Svc = typeof import("../../lib/orders/service");
let svc: Svc, rules: typeof import("../../lib/orders/rules"), prisma: import("@prisma/client").PrismaClient;
let storage: import("../../lib/orders/asset-storage").OrderAssetStorage, dir = "", admin = "";
const key = () => randomBytes(18).toString("base64url");
const prepared = (over: Record<string, unknown> = {}) => { const v = rules.validateOrderInput(orderBody({ idempotencyKey: key(), ...over })); assert.ok(v.ok); return v.order; };

before(async () => {
  if (SKIP) return;
  svc = await import("../../lib/orders/service");
  rules = await import("../../lib/orders/rules");
  ({ prisma } = await import("../../lib/prisma"));
  const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("select current_database() db");
  assert.match(db, /c3a_disposable/);
  dir = await mkdtemp(join(tmpdir(), "c3a-db-assets-"));
  storage = (await import("../../lib/orders/asset-storage")).localDiskStorage(dir);
  const company = await prisma.company.create({ data: { name: "Empresa ficticia C3a" } });
  admin = (await prisma.user.create({ data: { email: `admin.${key()}@ficticio.invalid`.toLowerCase(), name: "Superadmin ficticio", role: "SUPERADMIN", companyId: company.id } })).id;
});
after(async () => { if (!SKIP) { await prisma.$disconnect(); await rm(dir, { recursive: true, force: true }); } });

test("numeración única y correlativa bajo concurrencia (25 pedidos simultáneos)", { skip: SKIP }, async () => {
  const before = (await prisma.publicOrderCounter.findUnique({ where: { year: rules.orderYear(new Date()) } }))?.last ?? 0;
  const out = await Promise.all(Array.from({ length: 25 }, () => svc.createOrder(prepared())));
  const seqs = out.map(o => Number(o.number.split("-")[2])).sort((a, b) => a - b);
  assert.equal(new Set(out.map(o => o.number)).size, 25);
  assert.deepEqual(seqs, Array.from({ length: 25 }, (_, i) => before + i + 1), "sin huecos ni repetidos");
  assert.ok(out.every(o => rules.ORDER_NUMBER.test(o.number)));
});

test("idempotencia: envíos repetidos y simultáneos crean un solo pedido", { skip: SKIP }, async () => {
  const p = prepared();
  const all = await Promise.all(Array.from({ length: 5 }, () => svc.createOrder(p)));
  assert.equal(new Set(all.map(o => o.number)).size, 1);
  assert.equal(await prisma.publicOrder.count({ where: { idempotencyKey: p.input.idempotencyKey } }), 1);
  const again = await svc.createOrder(p);
  assert.ok(again.duplicate && again.uploadToken && again.number === all[0].number, "la reanudación renueva el permiso de subida");
});

test("originales: permiso, contenido, dimensiones, huella y almacenamiento aislado", { skip: SKIP }, async () => {
  const c = await svc.createOrder(prepared());
  const t = c.uploadToken!;
  assert.deepEqual(c.pendingAssets.sort(), ["ilogo00001", "iphoto0001"]);
  await assert.rejects(svc.receiveAsset(storage, c.number, "x".repeat(32), "ilogo00001", png(900, 300)), (e: { status?: number }) => e.status === 403);
  await assert.rejects(svc.receiveAsset(storage, c.number, t, "ilogo00001", new TextEncoder().encode("no es imagen")), (e: { status?: number }) => e.status === 415);
  await assert.rejects(svc.receiveAsset(storage, c.number, t, "ilogo00001", png(800, 300)), (e: { status?: number }) => e.status === 422);
  const r1 = await svc.receiveAsset(storage, c.number, t, "ilogo00001", png(900, 300));
  assert.equal(r1.duplicate, false);
  assert.equal((await svc.receiveAsset(storage, c.number, t, "ilogo00001", png(900, 300))).duplicate, true);
  await svc.receiveAsset(storage, c.number, t, "iphoto0001", png(1000, 1250));
  const o = await prisma.publicOrder.findUnique({ where: { number: c.number }, include: { assets: true, events: true } });
  assert.ok(o!.assets.every(a => a.status === "RECEIVED" && a.sha256?.length === 64 && existsSync(join(dir, ...a.storageKey!.split("/")))));
  assert.equal(o!.uploadTokenHash, null, "permiso revocado al completar los archivos");
  assert.ok(o!.events.some(e => e.kind === "ASSETS_COMPLETE"));
  const read = await svc.readAsset(storage, o!.assets[0].id);
  assert.ok(read && read.bytes.length > 0);
});

test("estados separados: confirmar no paga; fabricar exige pago, archivos, QR definitivo y revisión humana", { skip: SKIP }, async () => {
  const c = await svc.createOrder(prepared({ items: [orderBody().items[2]] })); // sin imágenes
  const o = (await prisma.publicOrder.findUnique({ where: { number: c.number }, include: { lines: true } }))!;
  await svc.changeOrderStatus(admin, o.id, "CONFIRMED");
  let cur = (await svc.getOrder(o.id))!;
  assert.equal(cur.status, "CONFIRMED"); assert.equal(cur.paymentStatus, "PENDING");
  await assert.rejects(svc.changeProduction(admin, o.id, "IN_PRODUCTION"), /pago no está confirmado/);
  await svc.reviewLineDesign(admin, o.lines[0].id, "APPROVED");
  // Pago (C3b) y perfil definitivo se simulan solo en esta base desechable para comprobar que el bloqueo se levanta.
  await prisma.publicOrder.update({ where: { id: o.id }, data: { paymentStatus: "PAID" } });
  await assert.rejects(svc.changeProduction(admin, o.id, "IN_PRODUCTION"), /QR de muestra/);
  await prisma.publicOrderLine.update({ where: { id: o.lines[0].id }, data: { profileCardId: "perfil-ficticio" } });
  await svc.changeProduction(admin, o.id, "IN_PRODUCTION");
  cur = (await svc.getOrder(o.id))!;
  assert.equal(cur.productionStatus, "IN_PRODUCTION");
  await assert.rejects(svc.changeOrderStatus(admin, o.id, "CANCELLED"), /fabricación/);
  await assert.rejects(svc.reviewLineDesign(admin, o.lines[0].id, "CHANGES_REQUESTED"), /ya no se puede revisar/);
  assert.ok((await prisma.adminAuditLog.count({ where: { entityType: "PublicOrder", entityId: o.id } })) >= 3);
});

test("conservación: purga pedidos ficticios vencidos y sus originales, nunca uno en fabricación", { skip: SKIP }, async () => {
  const far = new Date(Date.now() + 400 * 86400_000);
  const inProd = await prisma.publicOrder.count({ where: { productionStatus: "IN_PRODUCTION" } });
  const files = await prisma.publicOrderAsset.findMany({ where: { storageKey: { not: null } }, select: { storageKey: true } });
  const n = await svc.purgeExpiredOrders(storage, far);
  assert.ok(n > 0);
  assert.equal(await prisma.publicOrder.count(), inProd, "queda solo el pedido en fabricación");
  assert.ok(files.every(f => !existsSync(join(dir, ...f.storageKey!.split("/")))));
});
