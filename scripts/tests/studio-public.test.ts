import "./helpers/test-database";
// C2a · SmartNFC Studio público: diseño sin cuenta guardado en el carrito. Sin base de datos ni red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { priceCart } from "../../lib/cart/rules";
import { pricingItems, sanitizeStoredItems } from "../../components/cart/cart-store";
import { buildCartQuoteMessage, STUDIO_QUOTE_NOTE } from "../../lib/cart/quote-message";
import { COLOR_HEX } from "../../lib/personas/answers";
import {
  STUDIO_ESTILOS, STUDIO_EMPTY_DESIGN, sanitizeStudioDesign, studioFindings, studioSides, templateFor,
} from "../../lib/physical-card/public-design";

const read = (p: string) => readFileSync(p, "utf8");
const design = { name: "Ana Pérez", position: "Arquitecta", company: "Estudio Sur" };

test("diseño: limpia textos (marcado, controles, largo) y descarta diseños vacíos", () => {
  const d = sanitizeStudioDesign({ name: "  <b>Ana</b>\u0007  Pérez ", position: "x".repeat(90), company: 42, extra: "no" });
  assert.deepEqual(d, { name: "bAna/b Pérez", position: "x".repeat(40), company: "" });
  assert.equal(sanitizeStudioDesign({ name: "   " }), null);
  assert.equal(sanitizeStudioDesign("texto"), null);
});

test("carrito: cada producto conserva su propio diseño; solo los productos de Studio lo admiten", () => {
  const items = sanitizeStoredItems([
    { id: "CARD", quantity: 3, options: { estilo: "claro", color: "verde" }, design },
    { id: "PET_TAG", quantity: 1, design },
    { id: "CARD", quantity: 9, design: { name: "Duplicado" } },
  ]);
  assert.equal(items.length, 2, "una línea por producto, sin fusionar ni duplicar");
  assert.deepEqual(items[0], { id: "CARD", quantity: 3, options: { estilo: "claro", color: "verde" }, design });
  assert.deepEqual(items[1], { id: "PET_TAG", quantity: 1 }, "la chapita no hereda el diseño de la tarjeta");
});

test("precios: el servidor recibe solo id, cantidad y opciones (nunca los textos del diseño)", () => {
  const sent = pricingItems([{ id: "CARD", quantity: 2, options: { estilo: "oscuro", color: "azul" }, design }]);
  assert.deepEqual(sent, [{ id: "CARD", quantity: 2, options: { estilo: "oscuro", color: "azul" } }]);
  const cart = priceCart(sent as never, {});
  assert.equal(cart.lines[0].unitText, "$29.990", "precio individual del catálogo, calculado en servidor");
});

test("vista previa: plantilla del estilo, color elegido, sin imágenes ni contactos; NFC al frente y QR al reverso", () => {
  for (const estilo of STUDIO_ESTILOS) {
    const t = templateFor(estilo);
    const { front, back } = studioSides({ estilo, color: "rojo" }, design);
    assert.equal(front.layout, t.layout);
    assert.equal(t.layout === "minimal" ? front.secondary : front.primary, COLOR_HEX.rojo);
    assert.deepEqual([front.name, front.position, front.company], [design.name, design.position, design.company]);
    for (const s of [front, back]) assert.deepEqual([s.logoUrl, s.photoUrl, s.phone, s.email, s.website], ["", "", "", "", ""]);
    assert.deepEqual([front.nfcVisible, front.qrVisible, back.qrVisible], [true, false, true]);
  }
  assert.ok(studioFindings({ estilo: "oscuro", color: "azul" }, STUDIO_EMPTY_DESIGN).some(f => /nombre o la empresa/.test(f.message)));
});

test("cotización: incluye los textos del diseño y aclara que no es el arte final", () => {
  const cart = priceCart([{ id: "CARD", quantity: 1, options: { estilo: "claro", color: "verde" } }, { id: "PET_TAG", quantity: 1 }], {});
  const msg = buildCartQuoteMessage(cart, { CARD: design });
  assert.ok(msg.includes("Textos de la tarjeta: Nombre: Ana Pérez · Cargo: Arquitecta · Empresa: Estudio Sur"));
  assert.ok(msg.includes(STUDIO_QUOTE_NOTE));
  assert.ok(!/arte final aprobado|diseño final/i.test(msg.replace(STUDIO_QUOTE_NOTE, "")));
  assert.equal(buildCartQuoteMessage(cart).includes("Studio"), false, "sin diseño, el mensaje de C1 no cambia");
});

test("aislamiento: Studio público sin sesión, empresa, base de datos ni carga de archivos; editor privado intacto", () => {
  for (const f of ["lib/physical-card/public-design.ts", "components/studio/StudioCard.tsx", "app/studio/tarjeta/page.tsx"]) {
    assert.ok(!/prisma|next-auth|lib\/auth|physical-card\/auth|physical-designs\/actions|@vercel\/blob|type="file"/.test(read(f)), f);
  }
  assert.match(read("app/studio/tarjeta/page.tsx"), /if \(!cartEnabled\(\)\) notFound\(\);/);
  assert.match(read("app/dashboard/physical-designs/[designId]/PhysicalCardEditor.tsx"), /savePhysicalDesignAction/);
});
