import "./helpers/test-database";
// B1.2 — Confidencialidad comercial: los precios reservados (Soluciones NFC, campañas, llaveros multicampaña,
// distribuidores y grandes clientes) y los costos internos no deben llegar a respuestas públicas: páginas, componentes
// cliente, JavaScript público, API públicas, metadatos ni datos estructurados.
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { CATALOG, ONLINE_CHECKOUT_ENABLED, RESERVED_IDS, SIGNUPS_REOPENED, commercialStages, getCatalogEntry, isReserved, salesAction } from "../../lib/commercial/catalog";
import { PUBLIC_OFFERS, TARIFF_SOURCE, getPublicOffer } from "../../lib/commercial/public-offers";
import { PHYSICAL_CATALOG } from "../../lib/entitlements/catalog";

const ROOT = process.cwd();
const INTERNAL_MODULE = "lib/soluciones/pricing.ts";
const INTERNAL_MARKERS = /SOLUCIONES_PRICING|estimatedChipCostClp|chipPriceClp|assetMonthlyClp|monthlyCampaignFeeClp|quoteSolution\(/;
const PUBLIC_ENTRIES = ["app/layout.tsx", "app/page.tsx", "app/mascotas/page.tsx", "app/soluciones-nfc/page.tsx", "app/personas/page.tsx", "app/local/page.tsx", "app/empresas/page.tsx"];

function resolveImport(from: string, spec: string): string | null {
  if (!spec.startsWith(".") && !spec.startsWith("@/")) return null;
  const base = spec.startsWith("@/") ? join(ROOT, spec.slice(2)) : resolve(dirname(from), spec);
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")]) if (existsSync(c) && statSync(c).isFile()) return c;
  return null;
}
/** Grafo de imports estáticos (relativos y @/) alcanzable desde las páginas públicas. */
function reachable(entries: string[]): Set<string> {
  const seen = new Set<string>(); const stack = entries.map(e => join(ROOT, e));
  while (stack.length) {
    const f = stack.pop()!; if (seen.has(f) || !/\.(ts|tsx)$/.test(f)) continue; seen.add(f);
    for (const m of readFileSync(f, "utf8").matchAll(/(?:import|export)[^'"]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g)) {
      const r = resolveImport(f, m[1] ?? m[2] ?? m[3]); if (r) stack.push(r);
    }
  }
  return seen;
}
function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) { const p = join(dir, n); if (statSync(p).isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(n)) out.push(p); }
  return out;
}

test("B1.2: las ofertas reservadas no tienen ningún monto ni valor de referencia", () => {
  assert.deepEqual([...RESERVED_IDS].sort(), ["PARTNER_PROGRAMS", "PET_PARTNER", "SOL_ACTIVOS", "SOL_CAMPANAS", "SOL_CORPORATIVAS", "SOL_EXTINTORES", "SOL_LLAVEROS", "SOL_SEGURIDAD", "SOL_TURISMO", "SOL_UV"]);
  for (const id of RESERVED_IDS) {
    const e = getCatalogEntry(id);
    assert.equal(e.confidentiality, "reserved", id);
    assert.equal(e.availability, "quote", id);
    assert.equal(salesAction(id), "quote", id);
    assert.deepEqual(e.prices, [{ kind: "quote", charge: "quote", text: "Cotización" }], id);
    assert.equal(e.volumeTiers.length + e.variants.length, 0, id);
    assert.doesNotMatch(JSON.stringify(e), /\d{3,}|\$|clp|desde|referencial|costo|margen/i, id);
  }
  for (const e of CATALOG.filter(e => e.line === "soluciones")) assert.ok(isReserved(e.id), e.id);
});

test("B1.2: el módulo de condiciones internas no es alcanzable desde páginas públicas", () => {
  const files = reachable(PUBLIC_ENTRIES);
  assert.ok(files.size > 20, "el grafo de imports debe recorrer las páginas públicas");
  for (const f of files) {
    const rel = relative(ROOT, f).replace(/\\/g, "/");
    assert.notEqual(rel, INTERNAL_MODULE, "una página pública importa condiciones internas");
    assert.doesNotMatch(readFileSync(f, "utf8"), INTERNAL_MARKERS, `${rel} contiene valores comerciales reservados`);
  }
});

test("B1.2: ningún componente cliente, API ni código de app importa condiciones internas", () => {
  const sources = [...walk(join(ROOT, "app")), ...walk(join(ROOT, "components")), ...walk(join(ROOT, "content")), ...walk(join(ROOT, "lib/commercial"))];
  for (const f of sources) {
    const src = readFileSync(f, "utf8"); const rel = relative(ROOT, f).replace(/\\/g, "/");
    assert.doesNotMatch(src, /soluciones\/pricing/, `${rel} importa ${INTERNAL_MODULE}`);
    if (/^["']use client["']/.test(src.trimStart())) assert.doesNotMatch(src, INTERNAL_MARKERS, `${rel} (cliente) expone valores reservados`);
  }
});

test("B1.2: metadatos y datos estructurados no publican precios fuera de las líneas con tarifa pública", () => {
  // Personas, Locales y Empresas pueden declarar sus ofertas públicas en JSON-LD. Portada y Mascotas no declaran datos
  // estructurados de precio (sin cambio en B1.3) y Soluciones NFC (precio reservado) nunca los declara.
  for (const f of ["app/page.tsx", "app/mascotas/page.tsx", "app/soluciones-nfc/page.tsx"]) {
    const src = readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(src, /\boffers\s*:|\baggregate\s*:|priceCurrency|"@type"\s*:\s*"(Offer|AggregateOffer)"/, f);
  }
  for (const f of reachable(["app/soluciones-nfc/page.tsx"])) {
    const rel = relative(ROOT, f).split("\\").join("/");
    assert.doesNotMatch(readFileSync(f, "utf8"), /priceCurrency|priceSpecification|AggregateOffer/, rel);
  }
});

test("B1.2: los contenidos de Soluciones y del cotizador no contienen montos", () => {
  for (const f of ["content/soluciones/landing.ts", "content/soluciones/quote.ts", "components/soluciones/SolucionesQuote.tsx", "app/soluciones-nfc/page.tsx"]) {
    assert.doesNotMatch(readFileSync(join(ROOT, f), "utf8"), /\$\s?\d|\d{1,3}\.\d{3}\s?(CLP|\+ IVA)|\bCLP\b|valor(es)? desde|precio referencial/i, f);
  }
});

test("B1.3: tarifario:2026-12-02 — montos exactos, origen registrado y chapita Premium fuera del catálogo público", () => {
  const amounts = (id: Parameters<typeof getCatalogEntry>[0]) => getCatalogEntry(id).prices.map(p => (p.kind === "amount" ? [p.charge, p.amountClp, p.taxLabel] : p.kind));
  assert.deepEqual(getCatalogEntry("CARD").volumeTiers, [
    { min: 1, max: 4, unitClp: 29990 }, { min: 5, max: 19, unitClp: 24990 }, { min: 20, max: 49, unitClp: 21990 },
    { min: 50, max: 99, unitClp: 18990 }, { min: 100, max: null, unitClp: 15990 },
  ]);
  assert.deepEqual(amounts("CARD_REPLACEMENT"), [["one_time", 14990, "IVA incluido"]]);
  assert.deepEqual(amounts("PET_TAG"), [["one_time", 12990, "IVA incluido"]]);
  assert.deepEqual(amounts("PET_TAG_CUSTOM"), [["one_time", 14990, "IVA incluido"]]);
  assert.deepEqual(amounts("PET_TAG_REPLACEMENT"), [["one_time", 8990, "IVA incluido"]]);
  assert.deepEqual(["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"].map(id => amounts(id as "LOCAL_MINI")[0]), [["one_time", 19990, "IVA incluido"], ["one_time", 29990, "IVA incluido"], ["one_time", 39990, "IVA incluido"]]);
  assert.deepEqual(amounts("LOCAL_PRO"), [["membership", 14990, "IVA incluido"], ["membership", 149900, "IVA incluido"]]);
  assert.deepEqual(amounts("EMPRESAS_TEAM_5"), [["membership", 24990, "IVA incluido"], ["membership", 249900, "IVA incluido"]]);
  assert.deepEqual(amounts("EMPRESAS_TEAM_10"), [["membership", 44990, "IVA incluido"], ["membership", 449900, "IVA incluido"]]);
  assert.deepEqual(amounts("EMPRESAS_TEAM_25"), [["membership", 89990, "IVA incluido"], ["membership", 899900, "IVA incluido"]]);
  // Origen registrado en cada monto aprobado.
  for (const id of ["CARD", "CARD_REPLACEMENT", "PET_TAG", "PET_TAG_CUSTOM", "PET_TAG_REPLACEMENT", "LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL", "LOCAL_PRO", "EMPRESAS_TEAM_5", "EMPRESAS_TEAM_10", "EMPRESAS_TEAM_25", "PACK_3_MINI", "PACK_5_MINI"] as const)
    for (const p of getPublicOffer(id).prices) assert.equal(p.source, TARIFF_SOURCE, id);
  // Premium: precio aprobado pero sin especificaciones confirmadas → no existe en ningún dato público.
  // ($19.990 sí es el precio del soporte Mini de Locales; por eso el monto se verifica solo en la línea Mascotas.)
  assert.doesNotMatch(JSON.stringify(CATALOG) + JSON.stringify(PUBLIC_OFFERS), /premium/i);
  assert.doesNotMatch(JSON.stringify(CATALOG.filter(e => e.line === "mascotas")), /19990|19\.990/);
  for (const f of ["app/mascotas/page.tsx", "content/mascotas/landing.ts", "components/home/HomeLines.tsx", "content/home-lines.ts"])
    assert.doesNotMatch(readFileSync(join(ROOT, f), "utf8"), /premium|19\.?990/i, f);
  // Sin cobro activo.
  assert.equal(ONLINE_CHECKOUT_ENABLED, false);
  for (const e of CATALOG) assert.notEqual(salesAction(e.id), "checkout", e.id);
});

test("B1.4: packs Mini aprobados, D15 retirada sin conceder Pro, D16 con etapas separadas", () => {
  assert.deepEqual(["LOCAL_MINI", "PACK_3_MINI", "PACK_5_MINI"].map(id => getPublicOffer(id as "LOCAL_MINI").prices[0].amountClp), [19990, 49990, 74990]);
  assert.ok(!getPublicOffer("CARD").restrictions.some(r => r.decision === "D15"));
  // La tarjeta no otorga Pro: su derecho físico da solo el perfil básico.
  assert.equal(PHYSICAL_CATALOG.CARD.permanentProfile, true);
  assert.ok(!getPublicOffer("CARD").notPromoted && getPublicOffer("EMPRESAS_PRO").prices.map(p => p.amountClp).join() === "7990,79900", "Pro sin cambios");
  assert.deepEqual(SIGNUPS_REOPENED, { EMPRESAS_TEAM: false, LOCAL_PRO: false });
  for (const id of ["EMPRESAS_TEAM_5", "EMPRESAS_TEAM_10", "EMPRESAS_TEAM_25", "LOCAL_PRO"] as const) {
    assert.equal(getPublicOffer(id).availability, "suspended", id);
    assert.deepEqual(commercialStages(id), { pricesPublished: true, requestsOpen: true, contractingOpen: false, licenseActivation: "manual_superadmin" }, id);
  }
  for (const e of CATALOG) assert.equal(commercialStages(e.id).contractingOpen, false, e.id);
  for (const id of RESERVED_IDS) assert.equal(commercialStages(id).pricesPublished, false, id);
});
