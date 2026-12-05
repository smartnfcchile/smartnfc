import "./helpers/test-database";
// L3 · Compra de soportes de acrílico (Studio Local): carrito, packs Mini, pedidos mixtos, imágenes por tamaño físico
// y bloqueos de fabricación. Reglas puras, sin base de datos. Todos los datos son ficticios.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LOCAL_PRO_NOTICE, priceCart, validateCartInput } from "../../lib/cart/rules";
import { PACK_3_MINI_CLP, PACK_5_MINI_CLP, priceOf } from "../../lib/commercial/public-offers";
import { productionBlockers, validateOrderInput, type ProductionCheck } from "../../lib/orders/rules";
import { planImages } from "../../lib/orders/image-plan";
import { sanitizeStoredItems, pricingItems } from "../../components/cart/cart-store";
import { localDraftOf, localOptionsOf } from "../../lib/physical-local/order";
import { buildCartQuoteMessage } from "../../lib/cart/quote-message";
import { card, img, orderBody } from "./helpers/order-fixtures";

const MINI = priceOf("LOCAL_MINI", "one_time")!, STD = priceOf("LOCAL_STANDARD", "one_time")!, XL = priceOf("LOCAL_XL", "one_time")!;
const local = (key: string, id: "LOCAL_MINI" | "LOCAL_STANDARD" | "LOCAL_XL", quantity: number, plantilla = "resenas-premium", design: Record<string, unknown> = { business: "Café Ficticio" }, orientacion = "vertical") =>
  ({ key, id, quantity, options: { plantilla, orientacion }, design });

test("packs Mini sobre el TOTAL de unidades aunque los diseños sean distintos; precios solo del servidor", () => {
  const v = validateCartInput({ items: [local("m1", "LOCAL_MINI", 3, "resenas-premium"), local("m2", "LOCAL_MINI", 2, "carta-minimal"), { ...local("s1", "LOCAL_STANDARD", 1), unitClp: 1 }] });
  assert.ok(v.ok);
  const c = priceCart(v.items);
  assert.deepEqual(c.lines.map(l => [l.key, l.quantity]), [["m1", 3], ["m2", 2], ["s1", 1]], "líneas independientes, sin fusionar");
  const mini = c.lines.filter(l => l.id === "LOCAL_MINI");
  assert.equal(mini.reduce((a, l) => a + l.subtotalClp, 0), PACK_5_MINI_CLP, "5 Mini = Pack 5");
  assert.equal(mini.reduce((a, l) => a + l.discountClp, 0), 5 * MINI - PACK_5_MINI_CLP);
  assert.ok(mini.every(l => /Pack aplicado al total de 5 Mini: 1 × Pack 5 Mini/.test(l.pack ?? "")));
  assert.equal(c.lines[2].subtotalClp, STD, "Standard sin packs y con el precio vigente (no el del navegador)");
  assert.equal(c.productsSubtotalClp, PACK_5_MINI_CLP + STD);
  // 4 Mini en 4 diseños: Pack 3 + 1 unidad; 1 Mini: precio unitario.
  const four = priceCart([1, 2, 3, 4].map(n => local(`q${n}`, "LOCAL_MINI", 1, "redes-moderno")));
  assert.equal(four.productsSubtotalClp, PACK_3_MINI_CLP + MINI);
  assert.equal(priceCart([local("u", "LOCAL_MINI", 1)]).lines[0].pack, undefined);
  assert.equal(priceCart([local("x", "LOCAL_XL", 2)]).productsSubtotalClp, 2 * XL);
});

test("pedido mixto: cada producto con sus reglas; Local Pro informado, nunca cobrado ni exigido para comprar", () => {
  const c = priceCart([...[1, 2, 3, 4, 5].map(n => ({ key: `c${n}`, id: "CARD" as const, quantity: 2, options: { plantilla: "retrato" } })), local("m1", "LOCAL_MINI", 3)]);
  const cards = c.lines.filter(l => l.id === "CARD"), mini = c.lines.find(l => l.id === "LOCAL_MINI")!;
  assert.equal(cards[0].tier?.min !== undefined, true, "el tramo de tarjetas cuenta solo tarjetas");
  assert.equal(priceCart([...[1, 2, 3, 4, 5].map(n => ({ key: `c${n}`, id: "CARD" as const, quantity: 2, options: { plantilla: "retrato" } }))]).lines[0].unitClp, cards[0].unitClp, "agregar soportes no cambia el precio de las tarjetas");
  assert.equal(mini.subtotalClp, PACK_3_MINI_CLP);
  assert.equal(mini.notice, LOCAL_PRO_NOTICE);
  assert.ok(!cards.some(l => l.notice));
  assert.ok(!c.blockers.some(b => /Local Pro|licencia/i.test(b)), "la licencia no bloquea la compra del soporte");
  assert.ok(!c.lines.some(l => l.id === ("LOCAL_PRO" as never)), "nunca se agrega una suscripción");
  assert.equal(validateCartInput({ items: [{ id: "LOCAL_PRO", quantity: 1 }] }).ok, false);
  assert.equal(validateCartInput({ items: [{ id: "PACK_5_MINI", quantity: 1 }] }).ok, false, "los packs se aplican solos, no se compran como producto");
  const msg = buildCartQuoteMessage(c);
  assert.match(msg, /Pack aplicado al total de 3 Mini/);
  assert.match(msg, /se contrata por separado/);
});

test("carrito del navegador: diseño Local por línea, plantillas con guion y carritos anteriores intactos", () => {
  const raw = [
    { key: "m1", id: "LOCAL_MINI", quantity: 2, options: { plantilla: "resenas-premium", orientacion: "horizontal" }, local: { business: "Café Ficticio", images: { logo: img("ilogo00001", 900, 300) } }, design: { name: "x" } },
    { id: "CARD", quantity: 1, options: { estilo: "clasico" } }, // carrito anterior: sin key
    { id: "PET_TAG", quantity: 1, local: { business: "no" } },
  ];
  const s = sanitizeStoredItems(raw);
  assert.equal(s[0].options?.plantilla, "resenas-premium");
  assert.equal(s[0].local?.business, "Café Ficticio");
  assert.equal(s[0].design, undefined, "un soporte no guarda diseño de tarjeta");
  assert.equal(s[1].key, "CARD");
  assert.equal(s[2].local, undefined, "solo los soportes guardan diseño Local");
  assert.deepEqual(pricingItems(s)[0], { key: "m1", id: "LOCAL_MINI", quantity: 2, options: { plantilla: "resenas-premium", orientacion: "horizontal" } }, "el diseño no viaja al cálculo de precios");
  const d = localDraftOf("LOCAL_MINI", s[0].options, s[0].local!);
  assert.deepEqual([d.support, d.orientation, d.plantilla], ["LOCAL_MINI", "horizontal", "resenas-premium"]);
  assert.deepEqual(localOptionsOf(d), s[0].options);
});

test("pedido mixto: revisión humana por soporte, imágenes compartidas planificadas con el tamaño físico real", () => {
  const logo = img("ilogo00001", 900, 300);
  const body = orderBody({
    items: [
      card("a1", "retrato", "Ana Ficticia", { logo }),
      local("m1", "LOCAL_MINI", 3, "resenas-premium", { business: "Café Ficticio", images: { logo } }),
      local("x1", "LOCAL_XL", 1, "promocion-moderno", { business: "Café Ficticio", images: { logo, photo: img("iphoto0001", 1000, 1250) } }, "horizontal"),
    ],
  });
  const v = validateOrderInput(body);
  assert.ok(v.ok, v.ok ? "" : v.errors.join(" "));
  const { lines, assets } = v.order;
  assert.deepEqual(lines.map(l => [l.id, l.designReview]), [["CARD", "PENDING"], ["LOCAL_MINI", "PENDING"], ["LOCAL_XL", "PENDING"]]);
  assert.equal((lines[2].design as { business?: string }).business, "Café Ficticio");
  assert.deepEqual(lines[2].options, { plantilla: "promocion-moderno", orientacion: "horizontal" });
  assert.equal(assets.filter(a => a.ref === "ilogo00001").length, 1, "un logo compartido por tarjeta y soportes = un archivo");
  // El plan toma la MAYOR exigencia: el logo del XL se imprime mucho más grande que en la tarjeta CR80.
  const cardOnly = planImages([{ productId: "CARD", options: { plantilla: "retrato" }, design: card("a1", "retrato", "Ana", { logo }).design as never }]).get("ilogo00001")!;
  const logoPlan = assets.find(a => a.ref === "ilogo00001")!.plan;
  assert.ok(logoPlan.printWidthMm >= cardOnly.printWidthMm * 2, `${logoPlan.printWidthMm} mm vs ${cardOnly.printWidthMm} mm`);
  const photo = assets.find(a => a.ref === "iphoto0001")!;
  assert.equal(photo.kind, "photo");
  assert.ok(photo.plan.minWidth > 1000, "1000 px no alcanzan 300 ppp en la foto del XL: queda para revisión humana");
  assert.ok(lines[2].diagnostics.findings.some(f => /bajo 300/.test(f)));
  // Diseño de un soporte: se sanea igual que en Studio Local (sin HTML ni campos ajenos).
  const dirty = validateOrderInput(orderBody({ items: [local("m1", "LOCAL_MINI", 1, "resenas-premium", { business: "<b>Café</b>", hack: 1 })] }));
  assert.ok(dirty.ok);
  assert.deepEqual(dirty.order.lines[0].design, { business: "bCafé/b" });
});

test("fabricación bloqueada para soportes: pago, punto NFC/QR definitivo, especificaciones y revisión", () => {
  const v = validateOrderInput(orderBody({ items: [local("m1", "LOCAL_MINI", 1, "resenas-premium", { business: "Un nombre de local ficticio demasiado largo para caber", title: "Un título ficticio larguísimo que no cabe" }, "vertical")] }));
  assert.ok(v.ok);
  const l = v.order.lines[0];
  const base: ProductionCheck = { status: "CONFIRMED", paymentStatus: "PAID", assets: [], lines: [{ lineKey: l.key, productId: l.id, designReview: "APPROVED", profileCardId: "card-ficticia", diagnostics: { ...l.diagnostics, overflow: [] } }] };
  const b = productionBlockers(base).join(" ");
  assert.match(b, /especificaciones industriales sin confirmar/);
  assert.match(b, /Punto Inteligente NFC\/QR definitivo/, "un id de tarjeta no sustituye el punto del soporte");
  const pending = productionBlockers({ ...base, paymentStatus: "PENDING", lines: [{ ...base.lines[0], designReview: "PENDING" }] }).join(" ");
  assert.match(pending, /pago no está confirmado/);
  assert.match(pending, /Soporte 1: falta la aprobación humana/);
  assert.match(productionBlockers({ ...base, lines: [{ ...base.lines[0], diagnostics: { ...base.lines[0].diagnostics, overflow: ["title"] } }] }).join(" "), /Soporte 1: textos recortados/);
  assert.match(productionBlockers({ ...base, lines: [{ ...base.lines[0], diagnostics: { overflow: [], findings: [], requiredRefs: [], hasDesign: false } }] }).join(" "), /sin diseño de Studio Local/);
});
