import "./helpers/test-database";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { CATALOG, ONLINE_CHECKOUT_ENABLED, catalogByLine, getCatalogEntry, salesAction, taxBreakdown } from "../../lib/commercial/catalog";
import { CARD_VOLUME_TIERS, PUBLIC_OFFERS } from "../../lib/commercial/public-offers";

test("el catálogo incluye todas las ofertas públicas con sus montos intactos", () => {
  for (const o of PUBLIC_OFFERS) {
    const e = getCatalogEntry(o.id);
    assert.deepEqual(e.prices.filter(p => p.kind === "amount").map(p => p.kind === "amount" && p.amountClp), o.prices.filter(p => p.amountClp !== null).map(p => p.amountClp));
  }
});
test("ofertas pendientes de aprobación no exponen ningún monto", () => {
  // B1.2: Soluciones y distribuidores pasaron a "reservado". B1.3: la chapita recibió precio en el tarifario:2026-12-02,
  // así que hoy no queda ninguna oferta pendiente; la regla se sigue verificando para futuras altas.
  const pending = CATALOG.filter(e => e.availability === "pending_approval");
  assert.equal(pending.length, 0);
  for (const e of pending) for (const p of e.prices) { assert.equal(p.kind, "pending"); assert.equal(p.text, "Precio por confirmar"); }
});
test("tres ejes separados y cinco líneas presentes", () => {
  for (const l of ["personas", "mascotas", "locales", "empresas", "soluciones"] as const) assert.ok(catalogByLine(l).length > 0, l);
  for (const e of CATALOG) { assert.ok(["online", "quote"].includes(e.channel)); assert.ok(["operational", "unverified"].includes(e.functional)); }
  // L3: los soportes de acrílico pasan a venta online; packs, Local Pro, Empresas y Soluciones siguen por cotización.
  for (const e of [...catalogByLine("locales"), ...catalogByLine("empresas"), ...catalogByLine("soluciones")]) assert.equal(e.channel, ["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"].includes(e.id) ? "online" : "quote", e.id);
});
test("sin compra online: ninguna oferta devuelve checkout y las evaluables van a cotización", () => {
  assert.equal(ONLINE_CHECKOUT_ENABLED, false);
  for (const e of CATALOG) assert.notEqual(salesAction(e.id), "checkout", e.id);
  assert.equal(salesAction("PET_PARTNER"), "quote");
  assert.equal(salesAction("EMPRESAS_TEAM_26_PLUS"), "quote");
});
test("Empresas muestra neto referencial; los demás no", () => {
  const t = getCatalogEntry("EMPRESAS_TEAM_10").prices[0];
  assert.ok(t.kind === "amount" && t.netReferenceClp === Math.round(44990 / 1.19) && t.taxBasis === "gross");
  const c = getCatalogEntry("CARD").prices[0];
  assert.ok(c.kind === "amount" && c.netReferenceClp === undefined);
});
test("costos internos y precios de Soluciones sin aprobar no entran a la capa pública", () => {
  for (const f of readdirSync(join(process.cwd(), "lib/commercial")).filter(f => f.endsWith(".ts"))) {
    const src = readFileSync(join(process.cwd(), "lib/commercial", f), "utf8");
    assert.ok(!/estimatedChipCostClp/.test(src), `${f} referencia un costo interno`);
    assert.ok(!/soluciones\/pricing/.test(src), `${f} importa precios de Soluciones sin aprobar`);
  }
});

// ---------- Entrega B1 ----------
test("B1: cada oferta tiene un SKU único y estable", () => {
  const skus = CATALOG.map(e => e.sku);
  assert.equal(new Set(skus).size, skus.length);
  for (const e of CATALOG) assert.match(e.sku, /^SNFC-(PER|PET|LOC|EMP|SOL|SRV)-[A-Z0-9-]+$/, e.id);
  assert.equal(getCatalogEntry("CARD").sku, "SNFC-PER-CARD");
});
test("B1: un id no puede estar a la vez aprobado y pendiente (fuente única de precios)", () => {
  const ids = CATALOG.map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
  const approved = new Set(PUBLIC_OFFERS.map(o => o.id as string));
  for (const e of CATALOG.filter(e => e.availability === "pending_approval")) assert.ok(!approved.has(e.id), e.id);
});
test("B1: tramos por volumen leídos de su única fuente; sin variantes inventadas", () => {
  assert.deepEqual(getCatalogEntry("CARD").volumeTiers, CARD_VOLUME_TIERS);
  for (const e of CATALOG.filter(e => e.id !== "CARD")) assert.equal(e.volumeTiers.length, 0, e.id);
  for (const e of CATALOG) assert.equal(e.variants.length, 0, e.id);
  assert.deepEqual(getCatalogEntry("LOCAL_MINI").attributes, { format: "10 × 15 cm", material: "Acrílico personalizado", units: undefined });
});
test("B1: categorías y canales", () => {
  assert.equal(getCatalogEntry("CARD_REPLACEMENT").category, "replacement");
  assert.equal(getCatalogEntry("LOCAL_PRO").category, "membership");
  assert.equal(getCatalogEntry("EMPRESAS_PRO").category, "membership");
  assert.equal(getCatalogEntry("INSTALLATION").category, "implementation");
  for (const id of ["SOL_UV", "SOL_EXTINTORES", "SOL_TURISMO", "SOL_SEGURIDAD", "PET_PARTNER"] as const) {
    assert.equal(getCatalogEntry(id).requiresEvaluation, true, id); assert.equal(getCatalogEntry(id).purchaseFlow, "quote", id);
  }
  assert.equal(getCatalogEntry("SOL_UV").category, "project");
  // Carrito solo para Personas y Mascotas, y solo como elegibilidad futura.
  for (const e of CATALOG.filter(e => e.purchaseFlow === "cart")) assert.ok(["personas", "mascotas"].includes(e.line) || ["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"].includes(e.id), e.id);
  for (const e of [...catalogByLine("locales"), ...catalogByLine("empresas"), ...catalogByLine("soluciones")]) assert.equal(e.purchaseFlow, ["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"].includes(e.id) ? "cart" : "quote", e.id);
  assert.equal(getCatalogEntry("LOCAL_MINI").requiresLicense, "LOCAL_PRO");
});
test("B1: desglose IVA consistente con el neto referencial", () => {
  assert.deepEqual(taxBreakdown(29990), { grossClp: 29990, netClp: 25202, ivaClp: 4788, rate: 0.19 });
});
test("B1: la estructura pública no expone campos de costo interno", () => {
  for (const e of CATALOG) for (const k of Object.keys(e)) assert.ok(!/cost/i.test(k), `${e.id}.${k}`);
});
