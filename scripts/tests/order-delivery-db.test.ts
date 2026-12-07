import { selectDisposableDatabase } from "./helpers/test-database";
// D1 · Despacho y total definitivo en PostgreSQL DESECHABLE (loopback, nombre con "c3a_disposable"). Sin
// C3A_TEST_DATABASE_URL la suite se omite. Nunca Neon. Datos y valores ficticios.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { FICTITIOUS_BUYER } from "../../lib/checkout/buyer";
import { orderBody } from "./helpers/order-fixtures";

const URL_DB = process.env.C3A_TEST_DATABASE_URL;
const SKIP = !URL_DB;
if (URL_DB) selectDisposableDatabase(URL_DB, { requireNameIncludes: "c3a_disposable" });
process.env.NEXTAUTH_SECRET ||= "secreto-ficticio-de-prueba-d1";

let svc: typeof import("../../lib/orders/service"), ds: typeof import("../../lib/orders/delivery-service"), rules: typeof import("../../lib/orders/rules"), d: typeof import("../../lib/orders/delivery");
let prisma: import("@prisma/client").PrismaClient, storage: import("../../lib/orders/asset-storage").OrderAssetStorage, dir = "", admin = "";
const DEMO = { pickupEnabled: true, pickupAddress: "Dirección ficticia 123 (demo)", pickupHours: "Horario ficticio (demo)", localEnabled: true, localCostClp: 3500, localCommunes: ["Comuna Ficticia"], localLeadTime: null, nationalEnabled: true, quoteValidityDays: 7 };
const tokenOf = (path: string) => new URL(path, "http://x").searchParams.get("t")!;

async function prepare(delivery: "pickup" | "local" | "shipping", idempotencyKey = randomBytes(18).toString("base64url")) {
  const v = rules.validateOrderInput(orderBody({ idempotencyKey, items: [orderBody().items[2]], images: [], buyer: { ...FICTITIOUS_BUYER, delivery } }), await ds.loadDeliveryOptions());
  assert.ok(v.ok, JSON.stringify(!v.ok && v));
  return v.order;
}
async function order(delivery: "pickup" | "local" | "shipping") {
  const c = await svc.createOrder(await prepare(delivery), storage);
  const o = await prisma.publicOrder.findUniqueOrThrow({ where: { number: c.number } });
  return { c, o, token: tokenOf(c.reviewPath!) };
}

before(async () => {
  if (SKIP) return;
  [svc, ds, rules, d] = await Promise.all([import("../../lib/orders/service"), import("../../lib/orders/delivery-service"), import("../../lib/orders/rules"), import("../../lib/orders/delivery")]);
  ({ prisma } = await import("../../lib/prisma"));
  const [{ db }] = await prisma.$queryRawUnsafe<{ db: string }[]>("select current_database() db");
  assert.match(db, /c3a_disposable/);
  dir = await mkdtemp(join(tmpdir(), "d1-db-"));
  storage = (await import("../../lib/orders/asset-storage")).localDiskStorage(dir);
  const company = await prisma.company.create({ data: { name: "Empresa ficticia D1" } });
  admin = (await prisma.user.create({ data: { email: `admin.d1.${randomBytes(6).toString("hex")}@ficticio.invalid`, name: "Superadmin ficticio", role: "SUPERADMIN", companyId: company.id } })).id;
  await prisma.commerceDeliverySetting.deleteMany();
});
after(async () => { if (!SKIP) { await prisma.$disconnect(); await rm(dir, { recursive: true, force: true }); } });

test("sin configuración: retiro y local no se aceptan; con configuración ficticia se habilitan y quedan auditados", { skip: SKIP }, async () => {
  const opts = await ds.loadDeliveryOptions();
  assert.deepEqual([opts.pickup.enabled, opts.local.enabled, opts.shipping.enabled], [false, false, true]);
  await ds.saveDeliverySettings(admin, DEMO);
  const live = await ds.loadDeliveryOptions();
  assert.deepEqual([live.pickup.enabled, live.local.enabled, live.local.costClp], [true, true, 3500]);
  assert.equal(await prisma.adminAuditLog.count({ where: { action: "COMMERCE_DELIVERY_SETTINGS", actorUserId: admin } }), 1);
});

test("retiro y local: total definido al pedir (versión 1); el cliente lo acepta con su enlace; idempotente", { skip: SKIP }, async () => {
  for (const mode of ["pickup", "local"] as const) {
    const { o, c, token } = await order(mode);
    assert.equal(o.totalVersion, 1); assert.equal(o.totalClp, o.productsSubtotalClp + (mode === "local" ? 3500 : 0));
    assert.equal((await svc.createOrder(await prepare(mode, o.idempotencyKey), storage)).reviewPath, c.reviewPath, "reintento: mismo enlace");
    await assert.rejects(ds.acceptTotal(o.number, token, { version: 1, totalClp: o.totalClp! + 1 }), /cambió/);
    assert.deepEqual(await ds.acceptTotal(o.number, token, { version: 1, totalClp: o.totalClp! }), { duplicate: false });
    assert.deepEqual(await ds.acceptTotal(o.number, token, { version: 1, totalClp: o.totalClp! }), { duplicate: true });
    const after = await prisma.publicOrder.findUniqueOrThrow({ where: { id: o.id } });
    assert.ok(d.totalAccepted(after));
    assert.deepEqual(d.chargeBlockers(after, new Date(), { paymentsEnabled: true }), ["Pedido con datos ficticios: no se cobra."]);
    await assert.rejects(ds.setShippingQuote(admin, o.id, { costClp: 1000, carrier: null, expectedVersion: 1 }), /Solo el despacho nacional/);
  }
});

test("nacional: cotizar, aceptar, recotizar invalida la aceptación; versión obsoleta y aceptaciones simultáneas", { skip: SKIP }, async () => {
  const { o, token } = await order("shipping");
  assert.deepEqual([o.totalClp, o.totalVersion], [null, 0]);
  await assert.rejects(ds.acceptTotal(o.number, token, { version: 0, totalClp: 0 }), /aún no está cotizado/);
  await ds.setShippingQuote(admin, o.id, { costClp: 4990, carrier: "Transportista ficticio", expectedVersion: 0 });
  await assert.rejects(ds.setShippingQuote(admin, o.id, { costClp: 5990, carrier: null, expectedVersion: 0 }), /cambió mientras/, "versión obsoleta");
  const q = await prisma.publicOrder.findUniqueOrThrow({ where: { id: o.id } });
  assert.deepEqual([q.totalClp, q.totalVersion, q.deliveryCarrier], [q.productsSubtotalClp + 4990, 1, "Transportista ficticio"]);
  assert.ok(q.quoteExpiresAt && Math.abs(q.quoteExpiresAt.getTime() - Date.now() - 7 * 86400_000) < 60_000, "vigencia 7 días");
  // Cinco aceptaciones simultáneas de la misma versión: una sola queda registrada.
  const rs = await Promise.allSettled(Array.from({ length: 5 }, () => ds.acceptTotal(o.number, token, { version: 1, totalClp: q.totalClp! })));
  assert.ok(rs.every(r => r.status === "fulfilled"), JSON.stringify(rs.filter(r => r.status === "rejected").map(r => String((r as PromiseRejectedResult).reason?.message))));
  assert.equal(await prisma.publicOrderEvent.count({ where: { orderId: o.id, kind: "TOTAL_ACCEPTED" } }), 1);
  // Recotizar invalida la aceptación anterior; aceptar la versión vieja se rechaza.
  await ds.setShippingQuote(admin, o.id, { costClp: 6990, carrier: "Transportista ficticio", expectedVersion: 1 });
  const r2 = await prisma.publicOrder.findUniqueOrThrow({ where: { id: o.id } });
  assert.equal(r2.totalAcceptedVersion, null);
  assert.ok(d.chargeBlockers(r2, new Date(), { paymentsEnabled: true }).some(b => /no ha aceptado/.test(b)));
  await assert.rejects(ds.acceptTotal(o.number, token, { version: 1, totalClp: q.totalClp! }), /cambió/);
  await ds.acceptTotal(o.number, token, { version: 2, totalClp: r2.totalClp! });
  assert.equal(await prisma.publicOrderEvent.count({ where: { orderId: o.id, kind: "SHIPPING_QUOTE" } }), 2);
  // Pago registrado: el total queda bloqueado.
  await prisma.publicOrder.update({ where: { id: o.id }, data: { paymentStatus: "PAID" } }); // simulación (C3b)
  await assert.rejects(ds.setShippingQuote(admin, o.id, { costClp: 1, carrier: null, expectedVersion: 2 }), /pago ya fue registrado/);
  await assert.rejects(ds.acceptTotal(o.number, token, { version: 2, totalClp: r2.totalClp! }), /ya no admite/);
});

test("permisos y vencimiento: enlace ajeno o regenerado no sirve; enlace y cotización vencidos se rechazan", { skip: SKIP }, async () => {
  const a = await order("shipping"), b = await order("shipping");
  assert.equal(await ds.orderForReview(a.o.number, b.token), null, "el enlace de otro pedido no abre este");
  assert.equal(await ds.orderForReview("SNFC-2026-999999", a.token), null);
  await ds.setShippingQuote(admin, a.o.id, { costClp: 2990, carrier: null, expectedVersion: 0 });
  const later = new Date(Date.now() + 8 * 86400_000);
  await assert.rejects(ds.acceptTotal(a.o.number, a.token, { version: 1, totalClp: a.o.productsSubtotalClp + 2990 }, later), /venció/);
  await ds.regenerateReviewLink(admin, a.o.id);
  assert.equal(await ds.orderForReview(a.o.number, a.token), null, "regenerar invalida el enlace anterior");
  const fresh = await prisma.publicOrder.findUniqueOrThrow({ where: { id: a.o.id } });
  const link = ds.reviewLinkOf(fresh)!;
  assert.equal((await ds.orderForReview(a.o.number, tokenOf(link.path)))?.link, "ok");
  // Cotización vencida aunque el enlace siga vigente: no se acepta y el cobro queda bloqueado.
  await prisma.publicOrder.update({ where: { id: a.o.id }, data: { quoteExpiresAt: new Date(Date.now() - 1000) } });
  await assert.rejects(ds.acceptTotal(a.o.number, tokenOf(link.path), { version: 1, totalClp: fresh.totalClp! }), /cotización venció/);
  assert.ok(d.chargeBlockers(await prisma.publicOrder.findUniqueOrThrow({ where: { id: a.o.id } }), new Date(), { paymentsEnabled: true }).some(x => /venció/.test(x)));
  await svc.changeOrderStatus(admin, b.o.id, "CANCELLED");
  await assert.rejects(ds.setShippingQuote(admin, b.o.id, { costClp: 1, carrier: null, expectedVersion: 0 }), /ya no admite/);
});
