import "./helpers/test-database";
// B3.1/B3.2 · Carrito compartido Personas + Mascotas: catálogo, tramos genéricos, tipo de cobro, requisitos centralizados,
// personalización, entrega, datos del comprador, titularidad, API y aislamiento. Sin base de datos ni red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  CART_ENABLED_BY_LINE, CART_MAX_QTY, CART_PRODUCT_IDS, cartLabel, chargeOf, evaluateRequirements, priceCart, purchasability,
  requirementsFor, unitPriceFor, validateCartInput, type CartItemInput,
} from "../../lib/cart/rules";
import { PERSONALIZATION, cleanPersonalization } from "../../lib/cart/personalization";
import { DELIVERY_OPTIONS } from "../../content/commerce/delivery";
import { FICTITIOUS_BUYER, isValidRut, validateBuyer } from "../../lib/checkout/buyer";
import { verifyOwnership, type OwnershipLookup } from "../../lib/cart/ownership";
import { CATALOG, ONLINE_CHECKOUT_ENABLED, RESERVED_IDS, getCatalogEntry, type CatalogEntry } from "../../lib/commercial/catalog";
import { CARD_VOLUME_TIERS, CARD_REPLACEMENT_CLP, PET_TAG_CUSTOM_CLP, PET_TAG_REPLACEMENT_CLP, PET_TAG_STANDARD_CLP } from "../../lib/commercial/public-offers";
import { PERSONAS_LABELS } from "../../content/flows/personas";

const root = join(__dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const price = (items: CartItemInput[], o: Parameters<typeof priceCart>[1] = {}) => priceCart(items, o);

test("lista única por línea: solo Personas y Mascotas; Locales, Empresas y Soluciones vacías; sin Premium", () => {
  // L3 (decisión comercial aprobada): los soportes de acrílico Mini, Standard y XL se venden por carrito.
  assert.deepEqual([...CART_PRODUCT_IDS], ["CARD", "CARD_REPLACEMENT", "PET_TAG", "PET_TAG_CUSTOM", "PET_TAG_REPLACEMENT", "LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"]);
  assert.deepEqual([CART_ENABLED_BY_LINE.locales, CART_ENABLED_BY_LINE.empresas, CART_ENABLED_BY_LINE.soluciones].map(l => l.length), [3, 0, 0]);
  for (const id of CART_PRODUCT_IDS) assert.deepEqual(purchasability(id), { ok: true }, id);
  for (const id of RESERVED_IDS) assert.equal(purchasability(id).ok, false, id);
  for (const e of CATALOG.filter(e => ["empresas", "locales", "soluciones", "transversal"].includes(e.line) && !["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"].includes(e.id))) assert.equal(purchasability(e.id).ok, false, e.id);
  assert.ok(!CATALOG.some(e => /premium/i.test(`${e.id} ${e.name}`)));
  assert.equal(cartLabel("CARD"), "Tarjeta personalizada");
  assert.equal(ONLINE_CHECKOUT_ENABLED, false);
});

test("tarifario: Mascotas y reposiciones desde el catálogo", () => {
  const c = price([{ id: "PET_TAG", quantity: 1 }, { id: "PET_TAG_CUSTOM", quantity: 1 }, { id: "PET_TAG_REPLACEMENT", quantity: 1 }, { id: "CARD_REPLACEMENT", quantity: 1 }]);
  assert.deepEqual(Object.fromEntries(c.lines.map(l => [l.id, l.unitClp])), { PET_TAG: PET_TAG_STANDARD_CLP, PET_TAG_CUSTOM: PET_TAG_CUSTOM_CLP, PET_TAG_REPLACEMENT: PET_TAG_REPLACEMENT_CLP, CARD_REPLACEMENT: CARD_REPLACEMENT_CLP });
  assert.deepEqual([PET_TAG_STANDARD_CLP, PET_TAG_CUSTOM_CLP, PET_TAG_REPLACEMENT_CLP], [12990, 14990, 8990]);
});

test("tramos genéricos desde el catálogo: cinco tramos de la tarjeta y descuentos", () => {
  assert.equal(CARD_VOLUME_TIERS.length, 5);
  for (const t of CARD_VOLUME_TIERS) for (const q of [t.min, t.max ?? CART_MAX_QTY]) {
    const l = price([{ id: "CARD", quantity: q }]).lines[0];
    assert.equal(l.unitClp, t.unitClp, `q=${q}`); assert.equal(l.subtotalClp, t.unitClp * q); assert.equal(l.tier?.min, t.min);
    assert.equal(l.discountClp, (CARD_VOLUME_TIERS[0].unitClp - t.unitClp) * q);
  }
  assert.equal(price([{ id: "CARD", quantity: 4 }]).lines[0].tier?.next?.min, 5);
  assert.equal(price([{ id: "CARD", quantity: 100 }]).lines[0].tier?.next, null);
  const fake = { ...getCatalogEntry("PET_TAG"), volumeTiers: [{ min: 1, max: 9, unitClp: 1000 }, { min: 10, max: null, unitClp: 800 }] } as CatalogEntry;
  assert.equal(unitPriceFor(fake, 10).unitClp, 800, "cualquier producto con tramos en el catálogo");
  assert.equal(unitPriceFor(getCatalogEntry("PET_TAG"), 50).unitClp, PET_TAG_STANDARD_CLP, "sin tramos: precio base");
  assert.equal(price([{ id: "CARD", quantity: 4 }, { id: "CARD_REPLACEMENT", quantity: 10 }]).lines[0].unitClp, CARD_VOLUME_TIERS[0].unitClp);
});

test("tipo de cobro y requisitos centralizados (Locales y membresías preparados, no habilitados)", () => {
  assert.deepEqual(chargeOf(getCatalogEntry("CARD")), { type: "one_time", interval: null, nature: "physical" });
  assert.deepEqual(chargeOf(getCatalogEntry("EMPRESAS_PRO")), { type: "recurring", interval: "month", nature: "digital_service" });
  assert.equal(chargeOf(getCatalogEntry("LOCAL_PRO")).type, "recurring");
  assert.ok(requirementsFor("EMPRESAS_PRO").some(r => r.code === "recurring_not_enabled"));
  assert.ok(requirementsFor("LOCAL_MINI").some(r => r.code === "license" && r.license === "LOCAL_PRO"));
  assert.ok(requirementsFor("CARD_REPLACEMENT").some(r => r.code === "ownership" && r.kind === "card"));
  assert.ok(requirementsFor("PET_TAG_REPLACEMENT").some(r => r.code === "ownership" && r.kind === "pet"));
  assert.ok(requirementsFor("PET_TAG_CUSTOM").some(r => r.code === "personalization_pending"));
  assert.deepEqual(requirementsFor("CARD"), []);
  assert.equal(evaluateRequirements("CARD_REPLACEMENT", { ownershipVerified: { card: true } }).length, 0);
  assert.equal(evaluateRequirements("CARD_REPLACEMENT").length, 1);
  // L3 · En el soporte físico la licencia Local Pro es para FUNCIONAR: se informa (aviso), no bloquea la compra.
  assert.equal(evaluateRequirements("LOCAL_MINI").length, 0);
  assert.ok(requirementsFor("LOCAL_MINI").some(r => r.code === "license"));
  assert.notEqual(evaluateRequirements("LOCAL_PRO").length, 0);
});

test("personalización: solo opciones confirmadas; chapita personalizada pendiente", () => {
  const spec = PERSONALIZATION.CARD!;
  // C2b (opción A aprobada): `plantilla` de Studio, opcional, es alternativa validada a estilo + color.
  assert.deepEqual(spec.fields.map(f => [f.key, f.required]), [["estilo", true], ["color", true], ["plantilla", false]]);
  assert.equal(spec.satisfiedBy, "plantilla");
  assert.deepEqual(spec.fields[1].options.map(o => o.value), Object.keys(PERSONAS_LABELS.color));
  assert.deepEqual(cleanPersonalization("CARD", { estilo: "claro", color: "oro", material: "metal" }), { values: { estilo: "claro" }, missing: ["Color"] });
  assert.equal(PERSONALIZATION.PET_TAG_CUSTOM!.fields.length, 0);
  assert.ok(PERSONALIZATION.PET_TAG_CUSTOM!.blocksPurchase);
  const c = price([{ id: "CARD", quantity: 1, options: { estilo: "oscuro", color: "azul" } }]);
  assert.deepEqual(c.lines[0].personalization?.labels, ["Estilo: Oscuro", "Color: Azul"]);
  assert.ok(price([{ id: "CARD", quantity: 1 }]).blockers.some(b => /completa estilo y color/.test(b)));
  assert.ok(price([{ id: "PET_TAG_CUSTOM", quantity: 1 }]).blockers.some(b => /Personalización pendiente/.test(b)));
});

test("entrega: costo por definir nunca es gratis; total definitivo solo con todos los importes", () => {
  // D1 (aprobado): el retiro presencial es gratis, pero queda DESHABILITADO hasta configurar dirección y horario.
  assert.equal(DELIVERY_OPTIONS.shipping.costClp, null); assert.equal(DELIVERY_OPTIONS.pickup.costClp, 0); assert.equal(DELIVERY_OPTIONS.pickup.enabled, false); assert.equal(DELIVERY_OPTIONS.local.enabled, false);
  assert.equal(DELIVERY_OPTIONS.pickup.location, null); assert.equal(DELIVERY_OPTIONS.shipping.carrier, null);
  const items: CartItemInput[] = [{ id: "CARD", quantity: 5, options: { estilo: "claro", color: "verde" } }, { id: "PET_TAG", quantity: 2 }];
  const subtotal = CARD_VOLUME_TIERS[1].unitClp * 5 + PET_TAG_STANDARD_CLP * 2;
  const none = price(items);
  assert.equal(none.productsSubtotalClp, subtotal); assert.equal(none.totalClp, null); assert.equal(none.totalText, null);
  assert.ok(none.blockers.includes("Elige una modalidad de entrega."));
  const ship = price(items, { delivery: "shipping" });
  assert.equal(ship.totalClp, null); assert.equal(ship.delivery?.costText, "Por cotizar", "D1: el despacho nacional se cotiza por pedido");
  assert.ok(ship.blockers.some(b => /costo por definir/.test(b)));
  assert.ok(price(items, { delivery: "pickup" }).blockers.includes("Elige una modalidad de entrega."), "D1: retiro sin configurar no se ofrece");
  const configured = { ...DELIVERY_OPTIONS, shipping: { ...DELIVERY_OPTIONS.shipping, costClp: 5000 } };
  const def = price(items, { delivery: "shipping", deliveryOptions: configured });
  assert.equal(def.totalClp, subtotal + 5000); assert.equal(def.tax.base, "total");
  assert.equal(def.checkoutReady, false, "sigue en demostración");
  assert.ok(def.discountClp > 0 && def.discountText);
});

test("validación en servidor: ids, cantidades, opciones, entrega y precios del navegador ignorados", () => {
  for (const id of ["EMPRESAS_TEAM_5", "LOCAL_PRO", "PACK_3_MINI", "SOL_UV", "PET_PARTNER", "PET_TAG_PREMIUM", "CARD_ADDITIONAL", "EMPRESAS_PRO", 3, null])
    assert.equal(validateCartInput({ items: [{ id, quantity: 1 }] }).ok, false, String(id));
  for (const quantity of [0, -1, 1.5, "3", null, CART_MAX_QTY + 1]) assert.equal(validateCartInput({ items: [{ id: "PET_TAG", quantity }] }).ok, false, String(quantity));
  assert.equal(validateCartInput({ items: [], delivery: "drone" }).ok, false);
  const v = validateCartInput({ items: [{ id: "PET_TAG", quantity: 2, unitClp: 1 }, { id: "PET_TAG", quantity: 3 }, { id: "CARD", quantity: 1, options: { color: "rojo", hack: "x" } }], totalClp: 5, delivery: "pickup" });
  assert.ok(v.ok);
  // C2b.2 (aprobado): cada línea lleva su identificador `key`; productos sin varias líneas se siguen fusionando.
  assert.deepEqual(v.items, [{ key: "CARD", id: "CARD", quantity: 1, options: { color: "rojo" } }, { key: "PET_TAG", id: "PET_TAG", quantity: 5, options: {} }]);
  assert.equal(v.delivery, "pickup");
  assert.equal(validateCartInput({ items: [{ id: "CARD", quantity: 600 }, { id: "CARD", quantity: 600 }] }).ok, false);
});

test("comprador invitado: datos ficticios obligatorios, entrega y facturación", () => {
  assert.deepEqual(validateBuyer(FICTITIOUS_BUYER, { demo: true }), {});
  assert.match(validateBuyer({ ...FICTITIOUS_BUYER, email: "persona@gmail.com" }, { demo: true }).email!, /ficticios/);
  assert.equal(validateBuyer({ ...FICTITIOUS_BUYER, email: "persona@gmail.com" }, { demo: false }).email, undefined);
  const pickup = validateBuyer({ ...FICTITIOUS_BUYER, delivery: "pickup", address: { street: "", number: "", unit: "", commune: "", region: "" } }, { demo: true });
  assert.deepEqual(pickup, {}, "retiro presencial no exige dirección");
  assert.ok(validateBuyer({ ...FICTITIOUS_BUYER, address: { ...FICTITIOUS_BUYER.address, commune: "" } }, { demo: true })["address.commune"]);
  assert.deepEqual(validateBuyer({ ...FICTITIOUS_BUYER, document: "factura" }, { demo: true }), {});
  assert.ok(validateBuyer({ ...FICTITIOUS_BUYER, document: "factura", invoice: { ...FICTITIOUS_BUYER.invoice, rut: "11.111.111-2" } }, { demo: true })["invoice.rut"]);
  assert.ok(isValidRut("11.111.111-1") && isValidRut("12345678-5") && !isValidRut("12345678-9") && !isValidRut("abc"));
});

test("titularidad: solo unidades de la sesión; el id del navegador no basta", async () => {
  const mine = { id: "cardmine0000000001", label: "Mi tarjeta" };
  const lookup: OwnershipLookup = { cardsOf: async u => (u.id === "u1" ? [mine] : []), petsOf: async () => [] };
  assert.equal(await verifyOwnership(lookup, { id: "u1", companyId: "c1" }, "card", mine.id), true);
  assert.equal(await verifyOwnership(lookup, { id: "u2", companyId: "c1" }, "card", mine.id), false);
  assert.equal(await verifyOwnership(lookup, { id: "u1", companyId: "c1" }, "pet", mine.id), false);
  assert.equal(await verifyOwnership(lookup, { id: "u1", companyId: "c1" }, "card", "x' OR 1=1"), false);
  const prismaLookup = read("lib/cart/ownership-prisma.ts");
  assert.match(prismaLookup, /userId: u\.id, companyId: u\.companyId/);
  assert.match(prismaLookup, /ownerUserId: u\.id, companyId: u\.companyId, archivedAt: null/);
  assert.match(prismaLookup, /getCurrentUserContext\(\)/, "reutiliza la autenticación existente");
  assert.doesNotMatch(prismaLookup, /\.(update|create|delete|upsert)(Many)?\(/, "solo lectura");
  assert.match(read("app/api/cart/replacement-units/route.ts"), /status: 401/);
});

test("API: apagada por defecto; con interruptor calcula en servidor; sin sesión no verifica titularidad", async () => {
  const { POST } = await import("../../app/api/public/cart/route");
  const req = (body: unknown, h: Record<string, string> = {}) => new Request("http://localhost:3001/api/public/cart", { method: "POST", headers: { "content-type": "application/json", host: "localhost:3001", ...h }, body: typeof body === "string" ? body : JSON.stringify(body) });
  delete process.env.NEXT_PUBLIC_CART_ENABLED;
  assert.equal((await POST(req({ items: [] }))).status, 404);
  process.env.NEXT_PUBLIC_CART_ENABLED = "1";
  try {
    const ok = await POST(req({ items: [{ id: "CARD", quantity: 20, unitClp: 1 }, { id: "PET_TAG", quantity: 1 }], delivery: "shipping" }));
    assert.equal(ok.status, 200); assert.equal(ok.headers.get("cache-control"), "no-store");
    const { cart } = await ok.json();
    assert.equal(cart.productsSubtotalClp, CARD_VOLUME_TIERS[2].unitClp * 20 + PET_TAG_STANDARD_CLP);
    assert.equal(cart.totalClp, null); assert.equal(cart.checkoutReady, false);
    const rep = await (await POST(req({ items: [{ id: "CARD_REPLACEMENT", quantity: 1 }], replacementUnits: { card: "cardmine0000000001" } }))).json();
    assert.ok(rep.cart.blockers.some((b: string) => /falta verificar la titularidad/.test(b)), "sin sesión no hay verificación");
    assert.equal((await POST(req({ items: [{ id: "SOL_UV", quantity: 1 }] }))).status, 400);
    assert.equal((await POST(req("{no json"))).status, 400);
    assert.equal((await POST(req({ items: [] }, { "content-type": "text/plain" }))).status, 415);
    assert.equal((await POST(req({ items: [] }, { origin: "https://otro.example" }))).status, 403);
    assert.equal((await POST(req({ items: [], pad: "x".repeat(5000) }))).status, 413);
  } finally { delete process.env.NEXT_PUBLIC_CART_ENABLED; }
});

test("navegador: sin datos personales almacenados ni enviados; sin catálogo ni cálculo de precios en el cliente", () => {
  const store = read("components/cart/cart-store.ts");
  assert.match(store, /from "\.\.\/\.\.\/lib\/cart\/products"/, "lista única de productos");
  assert.doesNotMatch(store, /email|phone|telefono|correo|address|rut|Clp|sessionStorage/i);
  const checkout = read("components/cart/CheckoutView.tsx");
  assert.doesNotMatch(checkout.replace(/^\/\/.*$/gm, ""), /localStorage|sessionStorage/, "los datos del comprador no se almacenan");
  // D1: además de la modalidad, solo la comuna y solo en despacho local (cobertura); nunca nombre, correo, teléfono ni dirección.
  assert.match(checkout, /usePricedCart\(items, \{ delivery: buyer\.delivery, \.\.\.\(buyer\.delivery === "local" \? \{ commune: buyer\.address\.commune \} : \{\}\), replacementUnits: selected \}\)/, "al servidor solo va la modalidad de entrega (y la comuna en despacho local)");
  assert.doesNotMatch(checkout, /fetch\([^)]*buyer/);
  // C2a: al cálculo de precios van solo id, cantidad y opciones (los textos de Studio se quedan en el navegador).
  assert.match(read("components/cart/usePricedCart.ts"), /const priced = pricingItems\(items\);[\s\S]*body: JSON\.stringify\(\{ items: priced, \.\.\.extra \}\)/);
  for (const f of readdirSync(join(root, "components/cart")).filter(f => /\.tsx?$/.test(f)).map(f => `components/cart/${f}`)) {
    const s = read(f);
    assert.match(s, /^"use client";$/m, f);
    assert.doesNotMatch(s, /^import (?!type ).*lib\/(cart\/rules|commercial)\b/m, `${f}: el cliente no importa el catálogo ni calcula precios`);
  }
});

test("aislamiento: sin carrito en Empresas, Locales ni Soluciones; interruptor apagado por defecto", () => {
  const walk = (dir: string, out: string[] = []): string[] => { for (const f of readdirSync(join(root, dir))) { const p = `${dir}/${f}`; if (statSync(join(root, p)).isDirectory()) walk(p, out); else if (/\.tsx?$/.test(f)) out.push(p); } return out; };
  const users = [...walk("app"), ...walk("components")].filter(f => /AddToCartButton|CartLink|CartView|CheckoutView|components\/cart\//.test(read(f)) && !f.startsWith("components/cart/"));
  // D1: el enlace privado del pedido (/pedido/[number]) también exige el interruptor del carrito.
  assert.deepEqual(users.sort(), ["app/carrito/compra/page.tsx", "app/carrito/page.tsx", "app/mascotas/page.tsx", "app/pedido/[number]/page.tsx", "app/personas/page.tsx", "components/site/SiteHeader.tsx"]);
  // C1.1 (decisión del operador): el icono del carrito va en el encabezado común de todas las páginas comerciales.
  assert.match(read("components/site/SiteShell.tsx"), /showCart=\{cartEnabled\(\)\}/);
  assert.match(read("lib/cart/rules.ts"), /process\.env\.NEXT_PUBLIC_CART_ENABLED === "1"/);
  for (const p of ["app/carrito/page.tsx", "app/carrito/compra/page.tsx"]) assert.match(read(p), /if \(!cartEnabled\(\)\) notFound\(\);/);
});

test("C1 · cotización por WhatsApp: productos, cantidades, personalización y subtotal; sin presentarse como compra", async () => {
  const { buildCartQuoteMessage, cartQuoteUrl } = await import("../../lib/cart/quote-message");
  const estilo = Object.keys(PERSONAS_LABELS.estilo)[0];
  const cart = price([{ id: "CARD", quantity: 5, options: { estilo } }, { id: "PET_TAG", quantity: 2 }]);
  const msg = buildCartQuoteMessage(cart);
  assert.ok(msg.includes("5 × Tarjeta personalizada — $24.990 c/u"), "precio del tramo por volumen");
  assert.match(msg, /2 × Chapita estándar/);
  assert.match(msg, new RegExp(`Personalización: Estilo: ${PERSONAS_LABELS.estilo[estilo as keyof typeof PERSONAS_LABELS.estilo]}`));
  assert.match(msg, /Por elegir: Color/);
  assert.ok(msg.includes(`Subtotal de productos: ${cart.productsSubtotalText}`));
  assert.match(msg, /Despacho: por confirmar/);
  assert.match(msg, /no una compra confirmada/);
  assert.doesNotMatch(msg, /@|RUT|\+56/, "sin datos personales");
  assert.match(cartQuoteUrl(cart), /^https:\/\/wa\.me\/56930106251\?text=/);
  assert.equal(cart.checkoutEnabled, false, "el pago sigue apagado");
});
