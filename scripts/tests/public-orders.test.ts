import "./helpers/test-database";
// C3a · Pedidos públicos sin pago: reglas puras (sin base de datos). Todos los datos son ficticios.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import {
  ORDERS_ACCEPT_REAL_DATA, ORDER_CONSENT_VERSION, ORDER_NUMBER, canChangeOrderStatus, canChangeProduction, formatOrderNumber, orderRetentionDays, orderYear,
  productionBlockers, validateOrderInput, type ProductionCheck,
} from "../../lib/orders/rules";
import { inspectImage } from "../../lib/images/image-header";
import { getOrderAssetStorage, localDiskStorage } from "../../lib/orders/asset-storage";
import { FICTITIOUS_BUYER } from "../../lib/checkout/buyer";

export const png = (w: number, h: number, extra = 64) => {
  const b = new Uint8Array(33 + extra);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, w); new DataView(b.buffer).setUint32(20, h);
  return b;
};
const img = (id: string, w: number, h: number) => ({ id, w, h, scale: 1, x: 0, y: 0 });
const card = (key: string, plantilla: string, name: string, images?: Record<string, unknown>, quantity = 1) =>
  ({ key, id: "CARD", quantity, options: { plantilla }, design: { name, position: "Cargo ficticio", company: "Empresa Ficticia", ...(images ? { images } : {}) } });
export const orderBody = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: "k".repeat(30), consent: true, consentVersion: ORDER_CONSENT_VERSION, buyer: FICTITIOUS_BUYER,
  items: [
    card("a1", "retrato", "Ana Ficticia", { logo: img("ilogo00001", 900, 300), photo: img("iphoto0001", 1000, 1250) }),
    card("a2", "bandasuperior", "Bruno Ficticio", { logo: img("ilogo00001", 900, 300), photo: img("iphoto0001", 1000, 1250) }),
    card("a3", "circuito", "Carla Ficticia"), card("a4", "marcodorado", "Diego Ficticio"), card("a5", "oscuro", "Eva Ficticia"),
  ],
  ...over,
});

test("número SNFC-AÑO-CORRELATIVO y año según Chile", () => {
  assert.equal(formatOrderNumber(2026, 7), "SNFC-2026-000007");
  assert.match(formatOrderNumber(2026, 1234567), ORDER_NUMBER);
  assert.equal(orderYear(new Date("2027-01-01T02:00:00Z")), 2026, "31-12 23:00 en Santiago sigue siendo 2026");
});

test("pedido válido: 5 diseños, tramo por el total, despacho por definir sin total definitivo", () => {
  const v = validateOrderInput(orderBody());
  assert.ok(v.ok, JSON.stringify(!v.ok && v));
  const { priced, lines, assets, input } = v.order;
  assert.deepEqual(priced.lines.map(l => l.unitClp), [24990, 24990, 24990, 24990, 24990]);
  assert.equal(priced.totalClp, null, "costo de despacho indefinido: sin total definitivo");
  assert.equal(input.fictitious, true);
  assert.ok(lines.every(l => l.designReview === "PENDING"), "revisión humana obligatoria");
  assert.deepEqual(assets.map(a => a.ref).sort(), ["ilogo00001", "iphoto0001"], "la imagen compartida se pide una vez; la foto sin zona no cuenta dos veces");
  assert.deepEqual(lines[1].diagnostics.requiredRefs, ["ilogo00001"], "banda superior no imprime foto");
});

test("solo datos ficticios, consentimiento obligatorio, sin reposiciones como invitado", () => {
  assert.equal(ORDERS_ACCEPT_REAL_DATA, false);
  const real = validateOrderInput(orderBody({ buyer: { ...FICTITIOUS_BUYER, email: "persona@empresa.cl" } }));
  assert.ok(!real.ok && real.fields?.email);
  const noConsent = validateOrderInput(orderBody({ consent: false }));
  assert.ok(!noConsent.ok && /aceptar/.test(noConsent.errors[0]));
  const repl = validateOrderInput(orderBody({ items: [{ key: "r1", id: "CARD_REPLACEMENT", quantity: 1 }] }));
  assert.ok(!repl.ok && /reposiciones/i.test(repl.errors[0]));
  assert.ok(!validateOrderInput(orderBody({ idempotencyKey: "corta" })).ok);
});

test("diagnóstico con el dibujador común: textos recortados", () => {
  const v = validateOrderInput(orderBody({ items: [{ ...card("w1", "oscuro", "W".repeat(40)), design: { name: "W".repeat(40), position: "W".repeat(40), company: "", style: { nameScale: 1.25 } } }] }));
  assert.ok(v.ok);
  assert.ok(v.order.lines[0].diagnostics.overflow.length > 0);
});

test("estados separados y bloqueos de fabricación", () => {
  assert.ok(canChangeOrderStatus("RECEIVED", "CONFIRMED") && !canChangeOrderStatus("CANCELLED", "CONFIRMED") && !canChangeOrderStatus("RECEIVED", "COMPLETED"));
  assert.ok(canChangeProduction("NOT_STARTED", "IN_PRODUCTION") && !canChangeProduction("NOT_STARTED", "SHIPPED"));
  const base: ProductionCheck = {
    status: "CONFIRMED", paymentStatus: "PENDING",
    lines: [{ lineKey: "a", productId: "CARD", designReview: "PENDING", profileCardId: null, diagnostics: { overflow: ["name"], findings: [], requiredRefs: ["i1"], hasDesign: true } }],
    assets: [{ ref: "i1", status: "PENDING" }],
  };
  const b = productionBlockers(base).join(" ");
  for (const re of [/pago no está confirmado/, /Faltan 1 archivo/, /textos recortados/, /QR de muestra/, /aprobación humana/]) assert.match(b, re);
  assert.match(productionBlockers({ ...base, status: "RECEIVED" }).join(" "), /no está confirmado/);
  assert.deepEqual(productionBlockers({ ...base, paymentStatus: "PAID", lines: [{ ...base.lines[0], designReview: "APPROVED", profileCardId: "card1", diagnostics: { ...base.lines[0].diagnostics, overflow: [] } }], assets: [{ ref: "i1", status: "RECEIVED" }] }), []);
  assert.equal(orderRetentionDays(true), 30);
});

test("imágenes en servidor: contenido real, cabecera y límites", () => {
  assert.deepEqual(inspectImage(png(900, 300)), { type: "image/png", w: 900, h: 300 });
  assert.equal(inspectImage(new TextEncoder().encode("GIF89a no es png")), null);
  assert.equal(inspectImage(png(13000, 10)), null);
  assert.equal(inspectImage(new Uint8Array(15 * 1024 * 1024 + 1)), null);
});

test("adaptador local aislado: escritura atómica, sin rutas fuera de su carpeta, rechaza Vercel", async () => {
  const dir = await mkdtemp(join(tmpdir(), "c3a-assets-"));
  try {
    const s = localDiskStorage(dir);
    await s.put("order00001/asset00001", png(20, 20));
    assert.deepEqual(new Uint8Array((await s.get("order00001/asset00001"))!), png(20, 20));
    assert.deepEqual(await readFile(join(dir, "order00001", "asset00001")), Buffer.from(png(20, 20)));
    await assert.rejects(s.put("../fuera/asset00001", png(20, 20)));
    await s.remove("order00001/asset00001");
    assert.equal(await s.get("order00001/asset00001"), null);
    assert.throws(() => getOrderAssetStorage({ VERCEL: "1" } as NodeJS.ProcessEnv));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("apagado por defecto: la API responde 404 y el checkout no envía sin ORDERS_ENABLED", async () => {
  delete process.env.ORDERS_ENABLED;
  const { POST } = await import("../../app/api/public/orders/route");
  const r = await POST(new Request("http://localhost/api/public/orders", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
  assert.equal(r.status, 404);
  const assets = await import("../../app/api/public/orders/assets/route");
  assert.equal((await assets.POST(new Request("http://localhost/api/public/orders/assets", { method: "POST" }))).status, 404);
  const view = readFileSync(join(__dirname, "../../components/cart/CheckoutView.tsx"), "utf8");
  assert.match(view, /checked && orders &&/, "el envío solo existe con pedidos habilitados");
  assert.doesNotMatch(readFileSync(join(__dirname, "../../lib/commercial/catalog.ts"), "utf8"), /ONLINE_CHECKOUT_ENABLED = true/);
  assert.doesNotMatch(readFileSync(join(__dirname, "../../lib/orders/service.ts"), "utf8"), /@vercel\/blob|resend/i, "sin Blob ni correos");
});
