import "./helpers/test-database";
// D1 · Despacho y total definitivo: configuración, cobertura local, enlace privado y bloqueos de cobro. Reglas puras.
// Todos los valores son ficticios (sin direcciones ni tarifas reales).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DELIVERY_OPTIONS } from "../../content/commerce/delivery";
import { priceCart } from "../../lib/cart/rules";
import { validateOrderInput } from "../../lib/orders/rules";
import { chargeBlockers, checkReviewToken, cleanDeliverySettings, deliveryOptionsFrom, reviewToken, totalStage, type DeliverySettings, type TotalState } from "../../lib/orders/delivery";
import { FICTITIOUS_BUYER } from "../../lib/checkout/buyer";
import { orderBody } from "./helpers/order-fixtures";

const S: DeliverySettings = {
  pickupEnabled: true, pickupAddress: "Dirección ficticia 123 (demo)", pickupHours: "Horario ficticio (demo)",
  localEnabled: true, localCostClp: 3500, localCommunes: ["Comuna Ficticia", "Ñuñoa Demo"], localLeadTime: "Plazo ficticio",
  nationalEnabled: true, quoteValidityDays: 7,
};
const items = [{ key: "c1", id: "CARD" as const, quantity: 1, options: { plantilla: "retrato" } }];

test("configuración: lo incompleto queda deshabilitado; el retiro es gratis; sin fila rigen los valores del código", () => {
  assert.equal(deliveryOptionsFrom(null), DELIVERY_OPTIONS);
  const o = deliveryOptionsFrom(S);
  assert.deepEqual([o.pickup.enabled, o.pickup.costClp, o.local.enabled, o.local.costClp, o.shipping.enabled, o.shipping.costClp], [true, 0, true, 3500, true, null]);
  const partial = deliveryOptionsFrom({ ...S, pickupHours: null, localCommunes: [], localCostClp: null, nationalEnabled: false });
  assert.deepEqual([partial.pickup.enabled, partial.local.enabled, partial.shipping.enabled], [false, false, false]);
  // Validación de Superadmin: no se habilita lo incompleto, comunas sin duplicados (tildes/mayúsculas), rangos.
  assert.equal(cleanDeliverySettings({ pickupEnabled: "on" }).ok, false);
  assert.equal(cleanDeliverySettings({ localEnabled: "on", localCostClp: "3500" }).ok, false);
  assert.equal(cleanDeliverySettings({ localCostClp: "-1" }).ok, false);
  assert.equal(cleanDeliverySettings({ quoteValidityDays: "90" }).ok, false);
  const v = cleanDeliverySettings({ localEnabled: "on", localCostClp: "3500", localCommunes: "Ñuñoa Demo\nnunoa demo, Comuna <b>Ficticia</b>", nationalEnabled: "on" });
  assert.ok(v.ok);
  assert.deepEqual(v.value.localCommunes, ["Ñuñoa Demo", "Comuna b Ficticia /b"], "sin etiquetas HTML");
  assert.equal(v.value.quoteValidityDays, 7, "vigencia inicial: 7 días");
  assert.equal(v.value.pickupEnabled, false);
});

test("precios: retiro gratis, local solo dentro de cobertura, nacional por cotizar; opciones visibles solo habilitadas", () => {
  const opts = deliveryOptionsFrom(S);
  const sub = priceCart(items).productsSubtotalClp;
  const pick = priceCart(items, { delivery: "pickup", deliveryOptions: opts });
  assert.deepEqual([pick.totalClp, pick.delivery?.costText], [sub, "Gratis"]);
  const local = priceCart(items, { delivery: "local", commune: "  ñuñoa   DEMO ", deliveryOptions: opts });
  assert.equal(local.totalClp, sub + 3500);
  const out = priceCart(items, { delivery: "local", commune: "Otra Comuna", deliveryOptions: opts });
  assert.equal(out.totalClp, null);
  assert.ok(out.blockers.some(b => /fuera de cobertura/.test(b)));
  const nat = priceCart(items, { delivery: "shipping", deliveryOptions: opts });
  assert.deepEqual([nat.totalClp, nat.delivery?.costText], [null, "Por cotizar"]);
  assert.deepEqual(priceCart(items, { deliveryOptions: deliveryOptionsFrom({ ...S, localEnabled: false }) }).deliveryChoices.map(c => c.mode), ["pickup", "shipping"]);
  assert.deepEqual(priceCart(items).deliveryChoices.map(c => c.mode), ["shipping"], "sin configuración: solo nacional por cotizar");
});

test("pedido: la comuna fuera de cobertura y la modalidad deshabilitada se rechazan en servidor", () => {
  const opts = deliveryOptionsFrom(S);
  const body = (delivery: string, commune = "Comuna Ficticia") => orderBody({ items: [orderBody().items[2]], buyer: { ...FICTITIOUS_BUYER, delivery, address: { ...FICTITIOUS_BUYER.address, commune } } });
  const ok = validateOrderInput(body("local"), opts);
  assert.ok(ok.ok); assert.equal(ok.order.priced.totalClp, ok.order.priced.productsSubtotalClp + 3500);
  const out = validateOrderInput(body("local", "Otra"), opts);
  assert.ok(!out.ok && out.errors.some(e => /fuera de cobertura/.test(e)));
  assert.equal(validateOrderInput(body("pickup")).ok, false, "retiro sin configurar no se acepta");
  const pickup = validateOrderInput(body("pickup"), opts);
  assert.ok(pickup.ok); assert.equal(pickup.order.priced.totalClp, pickup.order.priced.productsSubtotalClp);
});

test("enlace privado: token derivado (HMAC), ligado al pedido y al nonce, con vencimiento; sin secreto falla cerrado", () => {
  const env = { NEXTAUTH_SECRET: "secreto-ficticio-de-prueba" } as NodeJS.ProcessEnv;
  const o = { id: "order1", reviewNonce: "nonce1", reviewExpiresAt: new Date(Date.now() + 3600_000) };
  const t = reviewToken(o.id, o.reviewNonce, env);
  assert.match(t, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(checkReviewToken(o, t, new Date(), env), "ok");
  assert.equal(checkReviewToken({ ...o, id: "order2" }, t, new Date(), env), "invalid", "otro pedido");
  assert.equal(checkReviewToken({ ...o, reviewNonce: "nonce2" }, t, new Date(), env), "invalid", "enlace regenerado");
  assert.equal(checkReviewToken(o, t, new Date(Date.now() + 7200_000), env), "expired");
  for (const bad of [undefined, "", "x".repeat(43), t.slice(1)]) assert.equal(checkReviewToken(o, bad, new Date(), env), "invalid");
  assert.throws(() => reviewToken("a", "b", {} as NodeJS.ProcessEnv), /secreto/);
});

test("chargeBlockers: nunca cobrar un total indefinido, no aceptado, vencido, distinto del aceptado, pagado o cancelado", () => {
  const now = new Date("2026-12-07T12:00:00Z");
  const base: TotalState = { status: "CONFIRMED", paymentStatus: "PENDING", deliveryMode: "shipping", fictitious: false, totalClp: 33490, totalVersion: 2, totalAcceptedClp: 33490, totalAcceptedVersion: 2, quoteExpiresAt: new Date("2026-12-10T12:00:00Z") };
  const pay = { paymentsEnabled: true, env: { NEXTAUTH_SECRET: "secreto-ficticio-de-prueba" } as NodeJS.ProcessEnv }; // secreto presente: se prueba el resto
  assert.deepEqual(chargeBlockers(base, now, pay), []);
  assert.equal(totalStage(base, now), "accepted");
  const has = (o: Partial<TotalState>, re: RegExp) => assert.ok(chargeBlockers({ ...base, ...o }, now, pay).some(b => re.test(b)), String(re));
  has({ totalClp: null, totalAcceptedClp: null }, /falta cotizar/);
  has({ totalAcceptedVersion: 1 }, /no ha aceptado/);
  has({ totalVersion: 3 }, /no ha aceptado/);
  has({ totalAcceptedClp: 30000 }, /no coincide/);
  has({ quoteExpiresAt: new Date("2026-12-07T11:00:00Z") }, /venció/);
  has({ paymentStatus: "PAID" }, /ya fue registrado/);
  has({ status: "CANCELLED" }, /cancelado/);
  has({ fictitious: true }, /ficticios/);
  assert.ok(chargeBlockers(base, now).some(b => /pasarela de pago no está habilitada/.test(b)), "pagos deshabilitados por defecto");
  assert.equal(totalStage({ ...base, totalClp: null }, now), "awaiting_quote");
  assert.equal(totalStage({ ...base, totalAcceptedVersion: null }, now), "to_accept");
  assert.equal(totalStage({ ...base, paymentStatus: "PAID" }, now), "paid");
  assert.equal(totalStage({ ...base, deliveryMode: "pickup", quoteExpiresAt: new Date(0) }, now), "accepted", "solo el despacho nacional vence");
});

test("sin secreto de enlaces: no hay enlace válido y el cobro queda bloqueado (el pedido no se pierde)", async () => {
  const { linkSecretConfigured } = await import("../../lib/orders/delivery");
  const none = {} as NodeJS.ProcessEnv;
  assert.equal(linkSecretConfigured(none), false);
  assert.equal(checkReviewToken({ id: "o", reviewNonce: "n", reviewExpiresAt: new Date(Date.now() + 1e6) }, "A".repeat(43), new Date(), none), "invalid", "sin secreto responde inválido (404), no error 500");
  const base: TotalState = { status: "CONFIRMED", paymentStatus: "PENDING", deliveryMode: "pickup", fictitious: false, totalClp: 1000, totalVersion: 1, totalAcceptedClp: 1000, totalAcceptedVersion: 1, quoteExpiresAt: null };
  assert.ok(chargeBlockers(base, new Date(), { paymentsEnabled: true, env: none }).some(b => /secreto de enlaces/.test(b)));
  assert.deepEqual(chargeBlockers(base, new Date(), { paymentsEnabled: true, env: { NEXTAUTH_SECRET: "secreto-ficticio-de-prueba" } as NodeJS.ProcessEnv }), []);
});
