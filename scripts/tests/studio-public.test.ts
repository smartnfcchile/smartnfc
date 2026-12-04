import "./helpers/test-database";
// C2a/C2b · SmartNFC Studio público: plantillas, estilo, carrito, cotización y dibujador común (vista previa/SVG/PDF).
// Sin base de datos ni red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { priceCart } from "../../lib/cart/rules";
import { pricingItems, sanitizeStoredItems } from "../../components/cart/cart-store";
import { buildCartQuoteMessage, STUDIO_QUOTE_NOTE } from "../../lib/cart/quote-message";
import { COLOR_HEX } from "../../lib/personas/answers";
import { PERSONAS_LABELS } from "../../content/flows/personas";
import { CANVAS, CARD, KNOWN_LAYOUTS, layoutCard, renderCardSvg } from "../../lib/physical-card/render";
import { renderCardPdf } from "../../lib/physical-card/render-pdf";
import { STUDIO_CATEGORIES, STUDIO_TEMPLATES } from "../../lib/physical-card/studio-templates";
import { PHYSICAL_CARD_TEMPLATES, makeTemplateSide } from "../../lib/physical-card/templates";
import { choiceFromOptions, sanitizeStudioDesign, studioFindings, studioSides } from "../../lib/physical-card/public-design";

const read = (p: string) => readFileSync(p, "utf8");
const design = { name: "Ana Pérez", position: "Arquitecta", company: "Estudio Sur" };
const SAFE = { x0: CARD.bleed + CARD.safe, x1: CANVAS.w - CARD.bleed - CARD.safe, y0: CARD.bleed + CARD.safe, y1: CANVAS.h - CARD.bleed - CARD.safe };

test("catálogo: 20 plantillas en las 6 categorías; las 4 primeras conservan los estilos aprobados", () => {
  assert.equal(STUDIO_TEMPLATES.length, 20);
  assert.deepEqual(new Set(STUDIO_TEMPLATES.map(t => t.category)), new Set(Object.keys(STUDIO_CATEGORIES)));
  assert.equal(new Set(STUDIO_TEMPLATES.map(t => t.id)).size, 20);
  for (const t of STUDIO_TEMPLATES) {
    assert.match(t.id, /^[a-z]{1,20}$/, `${t.id}: apto para las opciones del carrito`);
    assert.ok(KNOWN_LAYOUTS.includes(t.layout), `${t.id}: composición propia en el dibujador`);
    for (const c of t.colors) assert.match(c, /^#[0-9A-Fa-f]{6}$/);
  }
  assert.deepEqual(STUDIO_TEMPLATES.slice(0, 4).map(t => t.id), Object.keys(PERSONAS_LABELS.estilo));
});

test("diseño: textos y estilo saneados (HEX, tipografía, tamaño, alineación); diseños de C2a siguen siendo válidos", () => {
  const d = sanitizeStudioDesign({ name: " <b>Ana</b> ", position: "x".repeat(90), company: 1, style: { background: "FFF", accent: "#12ab9Z", text: "#0f172a", font: "comic", nameScale: 9, align: "center", extra: 1 } });
  assert.deepEqual(d, { name: "bAna/b", position: "x".repeat(40), company: "", style: { background: "#ffffff", text: "#0f172a", nameScale: 1.25, align: "center" } });
  assert.deepEqual(sanitizeStudioDesign(design), design, "C2a: solo textos");
  assert.equal(sanitizeStudioDesign({ name: " " }), null);
  assert.deepEqual(choiceFromOptions({ estilo: "claro", color: "verde" }), { plantilla: "claro", legacyAccent: COLOR_HEX.verde.toLowerCase() }, "carritos C1/C2a");
  assert.deepEqual(choiceFromOptions({ plantilla: "ondas" }), { plantilla: "ondas" });
});

test("carrito: diseño por producto (sin fusionar); al servidor solo van id, cantidad y opciones", () => {
  const style = { accent: "#ff0000" };
  const items = sanitizeStoredItems([{ id: "CARD", quantity: 3, options: { plantilla: "ondas" }, design: { ...design, style } }, { id: "PET_TAG", quantity: 1, design }, { id: "CARD", quantity: 9 }]);
  assert.deepEqual(items, [{ id: "CARD", quantity: 3, options: { plantilla: "ondas" }, design: { ...design, style } }, { id: "PET_TAG", quantity: 1 }]);
  assert.deepEqual(pricingItems(items), [{ id: "CARD", quantity: 3, options: { plantilla: "ondas" } }, { id: "PET_TAG", quantity: 1 }]);
});

test("servidor (opción A): la plantilla Studio valida la personalización; precio y reglas sin cambios", () => {
  const studio = priceCart([{ id: "CARD", quantity: 1, options: { plantilla: "ondas" } }], {}).lines[0];
  assert.deepEqual([studio.unitText, studio.personalization?.missing, studio.personalization?.labels], ["$29.990", [], ["Plantilla Studio: Ondas"]]);
  const legacy = priceCart([{ id: "CARD", quantity: 5, options: { estilo: "oscuro", color: "azul" } }], {}).lines[0];
  assert.deepEqual([legacy.unitText, legacy.personalization?.missing], ["$24.990", []], "estilo + color de C1 siguen valiendo");
  const bad = priceCart([{ id: "CARD", quantity: 1, options: { plantilla: "inventada" } }], {}).lines[0];
  assert.deepEqual(bad.personalization?.missing, ["Estilo", "Color"], "plantilla fuera del catálogo: se ignora");
});

test("dibujador: las 20 plantillas dibujan frente y reverso dentro del margen de seguridad, sin recortes con textos normales", () => {
  for (const t of STUDIO_TEMPLATES) {
    for (const side of Object.values(studioSides(t.id, { ...design, style: { align: "right" } }))) {
      const { shapes, issues } = layoutCard(side, { qrValue: "https://www.smartnfc.cl/personas", sample: true });
      assert.deepEqual(issues, [], `${t.id} ${side.layout}`);
      for (const s of shapes) if (s.t === "text" && s.size < 10) assert.ok(s.x >= SAFE.x0 - 0.01 && s.x <= SAFE.x1 + 0.01 && s.y >= SAFE.y0 && s.y <= SAFE.y1, `${t.id}: «${s.text}» fuera del margen`);
      for (const s of shapes) if (s.t === "qr") assert.ok(s.x >= SAFE.x0 && s.x + s.size <= SAFE.x1 && s.y + s.size <= SAFE.y1, `${t.id}: QR fuera del margen`);
    }
  }
  const long = studioFindings("oscuro", { ...design, name: "Bartolomé Hernández de la Fuente Villanueva" });
  assert.ok(long.some(f => /demasiado largo/.test(f.message)), "el desborde se informa");
  assert.ok(studioFindings("claro", { ...design, style: { text: "#fafafa" } }).some(f => /contraste/.test(f.message)), "contraste insuficiente");
});

test("SVG: textos escapados, QR de muestra rotulado, sin imágenes externas en Studio", () => {
  const { back } = studioSides("marcodorado", { ...design, name: "<script>x</script>" });
  const svg = renderCardSvg({ ...back, logoUrl: "https://evil.example/x.png" }, { qrValue: "https://www.smartnfc.cl/personas", sample: true, view: "bleed" });
  assert.ok(!svg.includes("<script>") && svg.includes("&lt;script&gt;"));
  assert.ok(svg.includes("QR DE MUESTRA"));
  assert.ok(!svg.includes("evil.example"), "Studio no carga imágenes remotas");
  assert.match(svg, new RegExp(`width="${CANVAS.w}mm"`), "archivo con sangrado en milímetros");
  const definitive = renderCardSvg(back, { qrValue: "https://www.smartnfc.cl/c/abc", view: "bleed" });
  assert.ok(!definitive.includes("QR DE MUESTRA"), "el QR definitivo no lleva el rótulo de muestra");
});

test("PDF: dos páginas CR80 con sangrado y corte declarados, tipografía de la plantilla", async () => {
  for (const id of ["oscuro", "marcodorado", "circuito"]) {
    const sides = studioSides(id, design);
    const bytes = await renderCardPdf([sides.front, sides.back], { qrValue: "https://www.smartnfc.cl/personas", sample: true, title: id });
    const pdf = await PDFDocument.load(bytes);
    assert.equal(pdf.getPageCount(), 2);
    const p = pdf.getPage(0), k = 72 / 25.4;
    assert.ok(Math.abs(p.getWidth() - CANVAS.w * k) < 0.01 && Math.abs(p.getHeight() - CANVAS.h * k) < 0.01);
    assert.ok(Math.abs(p.getTrimBox().width - CARD.trimW * k) < 0.01);
    const fonts = pdf.context.enumerateIndirectObjects().map(([, o]) => (o instanceof PDFDict ? o.get(PDFName.of("BaseFont"))?.toString() : undefined)).filter(Boolean);
    assert.ok(fonts.includes(id === "marcodorado" ? "/Times-Bold" : id === "circuito" ? "/Courier-Bold" : "/Helvetica-Bold"), `${id}: fuente ${fonts}`);
  }
});

test("editor privado: diseños guardados se dibujan sin modificarse (todas las plantillas existentes)", async () => {
  for (const t of PHYSICAL_CARD_TEMPLATES) {
    const front = makeTemplateSide(t, false), snapshot = JSON.stringify(front);
    const { issues } = layoutCard(front, { qrValue: "https://www.smartnfc.cl/c/x" });
    assert.deepEqual(issues, [], t.slug);
    assert.equal(JSON.stringify(front), snapshot, "el dibujador no altera el diseño");
  }
  const bytes = await renderCardPdf([makeTemplateSide(PHYSICAL_CARD_TEMPLATES[0], false), makeTemplateSide(PHYSICAL_CARD_TEMPLATES[0], true)], { qrValue: "https://www.smartnfc.cl/c/x" });
  assert.equal((await PDFDocument.load(bytes)).getPageCount(), 2);
  for (const r of ["app/api/physical-designs/[designId]/svg/route.ts", "app/api/physical-designs/[designId]/pdf/route.ts"]) {
    assert.match(read(r), /requireScopedDesign\(designId\)/, `${r}: sigue protegido`);
    assert.match(read(r), /render(CardSvg|CardPdf)\(/, `${r}: dibujador común`);
  }
  assert.match(read("app/dashboard/physical-designs/[designId]/PhysicalCardEditor.tsx"), /<CardArt side=\{side\} qrValue=\{initial\.publicUrl\} remoteImages/);
});

test("cotización: plantilla, textos y estilo; aclara que no es el arte final", () => {
  const cart = priceCart([{ id: "CARD", quantity: 1, options: { plantilla: "firma" } }], {});
  const msg = buildCartQuoteMessage(cart, { CARD: { ...design, style: { accent: "#9a3412", font: "serif", nameScale: 1.1 } } });
  assert.ok(msg.includes("Personalización: Plantilla Studio: Firma"));
  assert.ok(msg.includes("Textos de la tarjeta: Nombre: Ana Pérez · Cargo: Arquitecta · Empresa: Estudio Sur"));
  assert.ok(msg.includes("Estilo: acento #9a3412, tipografía Serif, nombre al 110 %"));
  assert.ok(msg.includes(STUDIO_QUOTE_NOTE));
  assert.ok(!buildCartQuoteMessage(cart).includes(STUDIO_QUOTE_NOTE), "sin diseño no se agrega el aviso de Studio");
});

test("aislamiento: Studio público sin sesión, empresa, base de datos ni carga de archivos", () => {
  for (const f of ["lib/physical-card/public-design.ts", "lib/physical-card/render.ts", "lib/physical-card/studio-templates.ts", "components/studio/StudioCard.tsx", "components/physical-card/CardArt.tsx", "app/studio/tarjeta/page.tsx"]) {
    assert.ok(!/prisma|next-auth|lib\/auth|physical-card\/auth|physical-designs\/actions|@vercel\/blob|type="file"/.test(read(f)), f);
  }
  assert.match(read("app/studio/tarjeta/page.tsx"), /if \(!cartEnabled\(\)\) notFound\(\);/);
});
