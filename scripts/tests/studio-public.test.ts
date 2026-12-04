import "./helpers/test-database";
// C2a/C2b · SmartNFC Studio público: plantillas, estilo, carrito, cotización y dibujador común (vista previa/SVG/PDF).
// Sin base de datos ni red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { inflateSync } from "node:zlib";
import { priceCart } from "../../lib/cart/rules";
import { pricingItems, sanitizeStoredItems } from "../../components/cart/cart-store";
import { buildCartQuoteMessage, STUDIO_QUOTE_NOTE } from "../../lib/cart/quote-message";
import { COLOR_HEX } from "../../lib/personas/answers";
import { PERSONAS_LABELS } from "../../content/flows/personas";
import { CANVAS, CARD, KNOWN_LAYOUTS, LOGO_ZONE, SAFE as RSAFE, containPlace, coverPlace, effectiveDpi, layoutCard, renderCardSvg } from "../../lib/physical-card/render";
import { CART_MAX_LINES, CART_MAX_QTY } from "../../lib/cart/products";
import { validateCartInput } from "../../lib/cart/rules";
import { headerSize, sniffType } from "../../components/studio/image-store";
import { renderCardPdf } from "../../lib/physical-card/render-pdf";
import { STUDIO_CATEGORIES, STUDIO_TEMPLATES } from "../../lib/physical-card/studio-templates";
import { PHYSICAL_CARD_TEMPLATES, makeTemplateSide } from "../../lib/physical-card/templates";
import { choiceFromOptions, sanitizeStudioDesign, studioFindings, studioImagesSummary, studioSides } from "../../lib/physical-card/public-design";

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

test("carrito (C2b.2): líneas de tarjeta independientes; carritos anteriores y Mascotas compatibles; al servidor no van textos ni imágenes", () => {
  const style = { accent: "#ff0000" };
  // Carrito C2a/C2b.1 (sin `key`): la tarjeta toma el id como identificador; una segunda tarjeta sin key pasa a ser otra línea.
  const items = sanitizeStoredItems([{ id: "CARD", quantity: 3, options: { plantilla: "ondas" }, design: { ...design, style } }, { id: "PET_TAG", quantity: 1, design }, { id: "PET_TAG", quantity: 4 }, { id: "CARD", quantity: 9 }]);
  assert.deepEqual(items, [{ key: "CARD", id: "CARD", quantity: 3, options: { plantilla: "ondas" }, design: { ...design, style } }, { key: "PET_TAG", id: "PET_TAG", quantity: 1 }, { key: "CARD-2", id: "CARD", quantity: 9 }]);
  assert.deepEqual(pricingItems(items), [{ key: "CARD", id: "CARD", quantity: 3, options: { plantilla: "ondas" } }, { key: "PET_TAG", id: "PET_TAG", quantity: 1 }, { key: "CARD-2", id: "CARD", quantity: 9 }]);
  const withImg = sanitizeStoredItems([{ key: "cabc", id: "CARD", quantity: 1, design: { ...design, images: { logo: { id: "iabcdefgh1", w: 900, h: 300, scale: 0.8, x: -1, y: 0 } } } }]);
  assert.ok(!JSON.stringify(pricingItems(withImg)).includes("iabcdefgh1"), "las imágenes no viajan al servidor");
  assert.equal(sanitizeStoredItems(Array.from({ length: 30 }, (_, i) => ({ key: `c${i}`, id: "CARD", quantity: 1 }))).length, CART_MAX_LINES);
});

test("servidor (C2b.2): cinco tarjetas con diseños distintos suman para el tramo; cada línea con su precio; reposiciones aparte", () => {
  const five = ["oscuro", "marcodorado", "circuito", "ondas", "propio"].map((plantilla, i) => ({ key: `c${i}`, id: "CARD" as const, quantity: 1, options: { plantilla } }));
  const cart = priceCart([...five, { key: "r", id: "CARD_REPLACEMENT" as const, quantity: 1 }], {});
  const cards = cart.lines.filter(l => l.id === "CARD");
  assert.deepEqual(cards.map(l => [l.key, l.quantity, l.unitText]), five.map(f => [f.key, 1, "$24.990"]), "5 tarjetas: tramo 5–19 en cada línea");
  assert.ok(cards.every(l => l.personalization?.missing.length === 0), "todas las plantillas (incl. diseño propio) validadas");
  assert.equal(cards.reduce((a, l) => a + l.discountClp, 0), 5 * 5000);
  const repl = cart.lines.find(l => l.id === "CARD_REPLACEMENT")!;
  assert.ok(!repl.tier && repl.discountClp === 0, "la reposición no recibe ni aporta descuento por volumen");
  assert.equal(priceCart(five.slice(0, 4), {}).lines[0].unitText, "$29.990", "4 tarjetas: precio base");
  // Validación: líneas separadas, tope de unidades al TOTAL, máximo de líneas y tamaño real del cuerpo.
  const v = validateCartInput({ items: five });
  assert.ok(v.ok && v.items.length === 5 && v.items.every((x, i) => x.key === `c${i}`));
  assert.equal(validateCartInput({ items: [{ key: "a", id: "CARD", quantity: CART_MAX_QTY }, { key: "b", id: "CARD", quantity: 1 }] }).ok, false, "tope sobre el total");
  const twenty = Array.from({ length: CART_MAX_LINES }, (_, i) => ({ key: `c${String(i).padStart(8, "0")}x`, id: "CARD", quantity: 49, options: { plantilla: "marcodorado" } }));
  assert.equal(validateCartInput({ items: [...twenty, { key: "z", id: "CARD", quantity: 1 }] }).ok, false, "máximo 20 líneas");
  const body = JSON.stringify({ items: twenty, delivery: "shipping", replacementUnits: { card: "x".repeat(30), pet: "x".repeat(30) } });
  assert.ok(body.length < 4000, `20 líneas caben en el límite del servidor (${body.length} de 4000 caracteres)`);
  assert.ok(validateCartInput(JSON.parse(body)).ok);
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

test("aislamiento: Studio público sin sesión, empresa, base de datos ni envío de archivos (imágenes solo en el navegador)", () => {
  for (const f of ["lib/physical-card/public-design.ts", "lib/physical-card/render.ts", "lib/physical-card/studio-templates.ts", "components/studio/StudioCard.tsx", "components/studio/image-store.ts", "components/physical-card/CardArt.tsx", "app/studio/tarjeta/page.tsx"]) {
    assert.ok(!/prisma|next-auth|lib\/auth|physical-card\/auth|physical-designs\/actions|@vercel\/blob|fetch\(|XMLHttpRequest|sendBeacon|FormData/.test(read(f)), f);
  }
  assert.match(read("components/studio/StudioCard.tsx"), /accept="image\/png,image\/jpeg"/, "solo PNG y JPG");
  assert.match(read("app/studio/tarjeta/page.tsx"), /if \(!cartEnabled\(\)\) notFound\(\);/);
});

test("imágenes (C2b.2): firma real del archivo y dimensiones desde la cabecera, sin decodificar", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x04, 0x38, 0, 0, 0x02, 0xc5]);
  assert.equal(sniffType(png), "image/png");
  assert.deepEqual(headerSize(png, "image/png"), { w: 1080, h: 709 });
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x02, 0x58, 0x03, 0x20, 3, 0, 0, 0]);
  assert.equal(sniffType(jpg), "image/jpeg");
  assert.deepEqual(headerSize(jpg, "image/jpeg"), { w: 800, h: 600 });
  assert.equal(sniffType(new TextEncoder().encode("<svg xmlns=")), null, "SVG rechazado");
  assert.equal(sniffType(new TextEncoder().encode("RIFF....WEBPVP8 ")), null, "WebP rechazado");
});

test("encuadre (C2b.2): sin deformar; logo dentro de su zona; resolución efectiva según tamaño impreso", () => {
  const zone = { x: 10, y: 10, w: 30, h: 10 };
  const logo = containPlace(zone, { w: 900, h: 300, scale: 1, x: 0, y: 0 });
  assert.ok(Math.abs(logo.w / logo.h - 3) < 1e-9 && logo.x >= zone.x - 1e-9 && logo.x + logo.w <= zone.x + zone.w + 1e-9 && logo.y + logo.h <= zone.y + zone.h + 1e-9);
  for (const x of [-1, 1]) { const p = containPlace(zone, { w: 300, h: 300, scale: 0.5, x, y: x }); assert.ok(p.x >= zone.x - 1e-9 && p.x + p.w <= zone.x + zone.w + 1e-9 && p.y >= zone.y - 1e-9 && p.y + p.h <= zone.y + zone.h + 1e-9, "nunca sale de la zona"); }
  const art = coverPlace({ x: 0, y: 0, w: CANVAS.w, h: CANVAS.h }, { w: 2000, h: 1000, scale: 1, x: 0, y: 0 });
  assert.ok(Math.abs(art.w / art.h - 2) < 1e-9 && art.h >= CANVAS.h - 1e-9 && art.w >= CANVAS.w, "cubre recortando, proporción intacta");
  assert.equal(effectiveDpi(1082, { x: 0, y: 0, w: CANVAS.w, h: CANVAS.h }), 300);
  // Logo pequeño con resolución suficiente para su zona: no se marca.
  const small = { ...design, images: { logo: { id: "iabcdefgh1", w: 360, h: 118, scale: 1, x: -1, y: 0 } } };
  assert.ok(!studioFindings("claro", small).some(f => /Logo/.test(f.message)), "360 px para 30 mm ≈ 305 ppp: suficiente");
  const tiny = { ...design, images: { logo: { id: "iabcdefgh1", w: 120, h: 40, scale: 1, x: -1, y: 0 } } };
  assert.ok(studioFindings("claro", tiny).some(f => f.level === "WARNING" && /Logo: resolución baja/.test(f.message)));
});

test("logos y fotos (C2b.2): las 20 plantillas con logo siguen sin recortes y dentro del margen; foto solo en plantillas con zona", () => {
  const imgs = { logo: { id: "iabcdefgh1", w: 1200, h: 400, scale: 1, x: 0, y: 0 }, photo: { id: "iabcdefgh2", w: 800, h: 1000, scale: 1.4, x: 0.2, y: -0.3 } };
  for (const t of STUDIO_TEMPLATES) {
    const { front } = studioSides(t.id, { ...design, images: imgs });
    const { shapes, issues, zones } = layoutCard(front, { qrValue: "x" });
    assert.deepEqual(issues, [], t.id);
    assert.ok(zones.logo && zones.logo.x >= RSAFE.x0 - 0.01 && zones.logo.x + zones.logo.w <= RSAFE.x1 + 0.01 && zones.logo.w <= LOGO_ZONE.w, `${t.id}: zona del logo`);
    const photo = shapes.find(s => s.t === "image" && s.ref === "iabcdefgh2");
    assert.equal(!!photo, ["iniciales", "retrato"].includes(t.id), `${t.id}: foto`);
    for (const s of shapes) if (s.t === "text" && s.size < 10) assert.ok(s.y <= RSAFE.y1 && s.x >= RSAFE.x0 - 0.01, `${t.id}: texto fuera`);
  }
  // Reverso: el QR nunca queda sobre la foto/insignia (si chocaría, esa cara va sin ella).
  for (const id of ["iniciales", "retrato"]) {
    const { back } = studioSides(id, { ...design, images: imgs });
    const { zones, shapes } = layoutCard(back, { qrValue: "x", sample: true });
    const ph = shapes.find(s => s.t === "image" || (s.t === "circle" && s.r > 8));
    const hit = ph && zones.qr && (ph.t === "image" ? ph.x + ph.w > zones.qr.x && ph.y + ph.h > zones.qr.y : ph.t === "circle" && ph.cx + ph.r > zones.qr.x && ph.cy + ph.r > zones.qr.y);
    assert.ok(!hit, `${id}: QR sobre la foto`);
  }
});

test("diseño propio (C2b.2): gráfica a sangre en frente y reverso; QR y NFC de SmartNFC con zonas reservadas", () => {
  const d = { ...design, mode: "custom" as const, images: { front: { id: "iabcdefgh3", w: 1082, h: 709, scale: 1, x: 0, y: 0 }, back: { id: "iabcdefgh4", w: 1500, h: 709, scale: 1, x: 0.5, y: 0 } } };
  const { front, back } = studioSides("propio", d, { iabcdefgh3: "blob:x/1", iabcdefgh4: "blob:x/2" });
  const f = layoutCard(front, { qrValue: "q" }), b = layoutCard(back, { qrValue: "q", sample: true });
  assert.ok(f.shapes.some(s => s.t === "image" && s.ref === "iabcdefgh3") && f.zones.nfc && !f.shapes.some(s => s.t === "text"), "frente: gráfica + NFC, sin textos");
  assert.ok(b.shapes.some(s => s.t === "qr") && b.zones.qr, "reverso: QR de SmartNFC");
  assert.ok(f.shapes.findIndex(s => s.t === "image") < f.shapes.findIndex(s => s.t === "rect" && s.r === 1.6 && s.fill === "#ffffff"), "base blanca del NFC sobre la gráfica");
  const svg = renderCardSvg(back, { qrValue: "q", sample: true, view: "bleed", guides: true });
  assert.ok(svg.includes('href="blob:x/2"') && svg.includes('preserveAspectRatio="none"') && svg.includes("#f59e0b"), "encuadre exacto y zonas reservadas visibles");
  const msgs = studioFindings("propio", d).map(x => x.message).join(" ");
  assert.match(msgs, /Gráfica del reverso: su proporción/); assert.doesNotMatch(msgs, /Gráfica del frente: su proporción/);
  assert.match(studioFindings("propio", { ...design, mode: "custom" }).map(x => x.message).join(" "), /Sube la gráfica del frente/);
  assert.equal(priceCart([{ id: "CARD", quantity: 1, options: { plantilla: "propio" } }], {}).lines[0].personalization?.labels[0], "Plantilla Studio: Diseño propio");
  const both = { ...design, images: { logo: { id: "iabcdefgh1", w: 9, h: 9, scale: 1, x: 0, y: 0 }, photo: { id: "iabcdefgh2", w: 9, h: 9, scale: 1, x: 0, y: 0 } } };
  assert.deepEqual([studioImagesSummary(both, "retrato"), studioImagesSummary(both, "oscuro")], ["logo y foto", "logo"], "solo lo que se imprime");
});

test("PDF (C2b.2): originales PNG/JPG incrustados tal cual, en el mismo rectángulo, foto con recorte circular", async () => {
  const pngBytes = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP4z8DwnwEImBgYGBgYGAA4BgID3tWv0AAAAABJRU5ErkJggg==", "base64"));
  const d = { ...design, images: { photo: { id: "iabcdefgh2", w: 2, h: 2, scale: 1, x: 0, y: 0 }, logo: { id: "iabcdefgh1", w: 2, h: 2, scale: 1, x: -1, y: 0 } } };
  const { front, back } = studioSides("retrato", d);
  const bytes = await renderCardPdf([front, back], { qrValue: "q", images: { iabcdefgh1: { bytes: pngBytes, type: "png" }, iabcdefgh2: { bytes: pngBytes, type: "png" } } });
  const pdf = await PDFDocument.load(bytes);
  const xobjects = pdf.context.enumerateIndirectObjects().filter(([, o]) => (o as { dict?: PDFDict }).dict?.get(PDFName.of("Subtype"))?.toString() === "/Image" && (o as unknown as { dict: PDFDict }).dict.get(PDFName.of("ColorSpace"))?.toString() === "/DeviceRGB");
  assert.equal(xobjects.length, 1, "imagen compartida incrustada una sola vez (su transparencia va en una máscara aparte)");
  const raw = pdf.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream).map(([, o]) => Buffer.from((o as PDFRawStream).getContents())).map(b => { try { return inflateSync(b).toString("latin1"); } catch { return b.toString("latin1"); } }).join("\n");
  assert.match(raw, / c\n[\s\S]* c\n[\s\S]*W\nn\n/, "trazado circular (curvas) usado como recorte");
});
