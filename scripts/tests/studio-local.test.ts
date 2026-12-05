import "./helpers/test-database";
// L1/L2 · Studio Local: formato físico configurable en el dibujador común, plantillas de soportes de acrílico Mini,
// Standard y XL, resolución efectiva por tamaño físico real y sin alterar las salidas de la tarjeta CR80. Sin base de datos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { PDFDocument } from "pdf-lib";
import { CR80_FORMAT, canvasOf, layoutCard, renderCardSvg, safeOf, type Rect } from "../../lib/physical-card/render";
import { renderCardPdf, renderShapesPdf } from "../../lib/physical-card/render-pdf";
import { studioSides } from "../../lib/physical-card/public-design";
import {
  LOCAL_EMPHASIS, LOCAL_FORMATS, LOGO_MIN_CONTRAST, contrastRatio, luminance, LOCAL_NFC_HEADLINE, LOCAL_OBJECTIVES, LOCAL_QR_MIN_MM, LOCAL_PROVISIONAL, LOCAL_STYLES, LOCAL_SUPPORT_IDS, LOCAL_TEMPLATES, artPixels, localFormatOf, layoutLocal, localImageDpi, renderLocalSvg, sanitizeLocalDraft,
  type LocalDraft, type LocalOrientation, type LocalSupportId,
} from "../../lib/physical-local/design";

const MM = 72 / 25.4;
const inside = (r: Rect, s: { x0: number; y0: number; x1: number; y1: number }) => r.x >= s.x0 - 0.01 && r.y >= s.y0 - 0.01 && r.x + r.w <= s.x1 + 0.01 && r.y + r.h <= s.y1 + 0.01;
const draft = (support: LocalSupportId, plantilla: string, design: LocalDraft["design"] = {}, orientation: LocalOrientation = "vertical") => ({ support, plantilla, orientation, design } as LocalDraft);
const overlap = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("CR80 sigue siendo el formato predeterminado: medidas del SVG y del PDF sin cambios", async () => {
  assert.deepEqual([CR80_FORMAT.trimW, CR80_FORMAT.trimH, CR80_FORMAT.bleed], [85.6, 53.98, 3]);
  const sides = studioSides("oscuro", { name: "Ana Ficticia", position: "", company: "" } as never);
  const svg = renderCardSvg(sides.front, { qrValue: "q", view: "bleed" });
  assert.match(svg, /viewBox="0 0 91.6 59.98" width="91.6mm" height="59.98mm"/);
  assert.match(renderCardSvg(sides.front, { qrValue: "q", view: "trim" }), /viewBox="3 3 85.6 53.98"/);
  const pdf = await PDFDocument.load(await renderCardPdf([sides.front, sides.back], { qrValue: "q" }));
  const [p] = pdf.getPages();
  assert.equal(pdf.getPageCount(), 2);
  assert.ok(Math.abs(p.getWidth() - 91.6 * MM) < 0.01 && Math.abs(p.getHeight() - 59.98 * MM) < 0.01);
  assert.equal(pdf.getSubject(), "Tarjeta SmartNFC CR80 (85,6 × 53,98 mm) con 3 mm de sangrado");
  assert.ok(layoutCard(sides.back, { qrValue: "q" }).shapes.some(s => s.t === "qr"));
});

test("formatos Local: medidas físicas reales (no CR80), sangrado y datos provisionales declarados", async () => {
  assert.deepEqual(LOCAL_SUPPORT_IDS.map(id => [LOCAL_FORMATS[id].trimW, LOCAL_FORMATS[id].trimH]), [[100, 150], [150, 200], [200, 300]]);
  for (const id of LOCAL_SUPPORT_IDS) {
    const f = LOCAL_FORMATS[id], c = canvasOf(f);
    assert.ok(f.provisional?.length && f.provisional === LOCAL_PROVISIONAL, "medidas industriales marcadas como provisionales");
    assert.match(renderLocalSvg(draft(id, "resenas-premium"), { qrValue: "q", view: "bleed" }), new RegExp(`width="${c.w}mm" height="${c.h}mm"`));
    const l = layoutLocal(draft(id, "resenas-premium"), { qrValue: "q" });
    const pdf = await PDFDocument.load(await renderShapesPdf([l.shapes], f, { subject: f.name }));
    const p = pdf.getPage(0), t = p.getTrimBox();
    assert.ok(Math.abs(p.getWidth() - c.w * MM) < 0.01 && Math.abs(p.getHeight() - c.h * MM) < 0.01, `${id}: página con sangrado`);
    assert.ok(Math.abs(t.width - f.trimW * MM) < 0.01 && Math.abs(t.x - f.bleed * MM) < 0.01, `${id}: caja de corte`);
  }
  assert.deepEqual(artPixels(LOCAL_FORMATS.LOCAL_XL), { w: 2433, h: 3614 });
});

test("21 plantillas (7 objetivos × 3 estilos) en 3 formatos y 2 orientaciones: sin choques, QR y NFC en zona segura", () => {
  assert.equal(LOCAL_TEMPLATES.length, 21);
  assert.equal(new Set(LOCAL_TEMPLATES.map(t => t.id)).size, 21);
  assert.equal(LOCAL_OBJECTIVES.length * LOCAL_STYLES.length, 21);
  const images = { logo: { id: "ilogo00001", w: 3000, h: 1000, scale: 1, x: 0, y: 0 }, photo: { id: "iphoto0001", w: 2400, h: 3000, scale: 1, x: 0, y: 0 } };
  for (const id of LOCAL_SUPPORT_IDS) for (const o of ["vertical", "horizontal"] as const) for (const t of LOCAL_TEMPLATES) for (const e of LOCAL_EMPHASIS) for (const withImages of [false, true]) {
    const name = `${id}/${o}/${t.id}/${e.id}${withImages ? " con logo y foto" : ""}`;
    const l = layoutLocal(draft(id, t.id, { business: "Café Ficticio", lines: ["+56 9 0000 0000", "Lun a sáb 9:00–20:00", "Av. Ficticia 123"], emphasis: e.id, ...(withImages ? { images } : {}) }, o), { qrValue: "https://smartnfc.cl/p/x", sample: true });
    const sf = safeOf(l.format);
    assert.deepEqual(l.issues, [], name);
    if (l.zones.logo) assert.ok(!overlap(l.zones.logo, l.zones.qr!) && !overlap(l.zones.logo, l.zones.nfc!), `${name}: el logo no toca el QR ni el NFC`);
    assert.ok(inside(l.zones.qr!, sf) && inside(l.zones.nfc!, sf), `${name}: QR y NFC dentro del margen de seguridad`);
    assert.ok(!overlap(l.zones.qr!, l.zones.nfc!), `${name}: QR y NFC no se superponen`);
    for (const s of l.shapes) if (s.t === "text") assert.ok(s.y > sf.y0 && s.y < sf.y1 && s.x > sf.x0 - 0.01 && s.x < sf.x1, `${name}: «${s.text}» dentro del margen`);
    if (o === "horizontal") assert.ok(l.format.trimW > l.format.trimH, `${name}: horizontal`);
    const qrShape = l.shapes.find(s => s.t === "qr");
    assert.ok(qrShape && qrShape.t === "qr" && qrShape.size >= LOCAL_QR_MIN_MM - 1e-9, `${name}: QR legible (≥ ${LOCAL_QR_MIN_MM} mm)`);
  }
});

test("NFC primero (L2.2): predeterminado, llamado «ACERCA TU CELULAR AQUÍ», zona de acercamiento mayor que el QR y QR secundario", () => {
  for (const id of LOCAL_SUPPORT_IDS) for (const o of ["vertical", "horizontal"] as const) for (const t of LOCAL_TEMPLATES) {
    const l = layoutLocal(draft(id, t.id, {}, o), { qrValue: "q", sample: true });
    const txt = l.shapes.filter(s => s.t === "text").map(s => (s as { text: string }).text).join(" | ");
    assert.match(txt, /ACERCA TU/, `${id}/${o}/${t.id}: llamado NFC`);
    assert.match(txt, /O escanea/, `${id}/${o}/${t.id}: QR como alternativa`);
    const nfc = l.zones.nfc!, qr = l.zones.qr!;
    assert.ok(nfc.w * nfc.h > qr.w * qr.h, `${id}/${o}/${t.id}: la zona NFC domina`);
    const qrBal = layoutLocal(draft(id, t.id, { emphasis: "qr" }, o), { qrValue: "q" }).zones;
    assert.ok(qrBal.qr!.w > qrBal.nfc!.h, `${id}/${o}/${t.id}: «QR principal» conserva el QR grande`);
  }
  assert.equal(LOCAL_NFC_HEADLINE, "ACERCA TU CELULAR AQUÍ");
  assert.equal(sanitizeLocalDraft({ design: { emphasis: "x" } }).design.emphasis, undefined);
  assert.equal(sanitizeLocalDraft({ design: { emphasis: "balanced" } }).design.emphasis, "balanced");
});

test("NFC principal L2.3: sin recuadro de zona, celular más grande si hay espacio, QR alternativo legible y sin promesas de velocidad", () => {
  const size = (l: ReturnType<typeof layoutLocal>) => l.zones.nfc!.h;
  const roomy = layoutLocal(draft("LOCAL_MINI", "carta-premium"), { qrValue: "q", sample: true });
  const tight = layoutLocal(draft("LOCAL_MINI", "contacto-premium", { business: "Café Ficticio", lines: ["a", "b", "c"] }), { qrValue: "q", sample: true });
  assert.ok(size(roomy) > size(tight), "con espacio el celular es más grande; con mucho texto pasa a fila compacta");
  for (const id of LOCAL_SUPPORT_IDS) for (const o of ["vertical", "horizontal"] as const) for (const t of LOCAL_TEMPLATES) {
    const l = layoutLocal(draft(id, t.id, { business: "Café Ficticio" }, o), { qrValue: "q", sample: true });
    const n = l.zones.nfc!;
    assert.ok(!l.shapes.some(s => s.t === "rect" && Math.abs(s.x - n.x) < 0.01 && Math.abs(s.w - n.w) < 0.01), `${id}/${o}/${t.id}: sin recuadro sobre la zona NFC`);
    const txt = l.shapes.filter(s => s.t === "text") as { text: string; size: number }[];
    assert.ok(!txt.some(s => /instante|segundo|rápid/i.test(s.text)), `${id}/${o}/${t.id}: sin promesas de velocidad`);
    const label = txt.find(s => /^O escanea/.test(s.text))!;
    assert.ok(label.size >= 3.4, `${id}/${o}/${t.id}: texto del QR legible (${label.size} mm)`);
    const [a, b] = txt.filter(s => s.text === "ACERCA TU" || s.text === "CELULAR AQUÍ");
    assert.ok(a && b && a.size === b.size, `${id}/${o}/${t.id}: llamado en dos líneas del mismo tamaño`);
  }
  assert.ok(contrastRatio(luminance("#0f172a"), luminance("#111827")) < LOGO_MIN_CONTRAST && contrastRatio(luminance("#ffffff"), luminance("#0f172a")) > LOGO_MIN_CONTRAST);
});

test("orientación horizontal: medidas intercambiadas y provisionales; tipografía y tamaño del título aplicados", () => {
  const h = localFormatOf("LOCAL_STANDARD", "horizontal");
  assert.deepEqual([h.trimW, h.trimH, h.sizeLabel], [200, 150, "20 × 15 cm"]);
  assert.ok(h.provisional === LOCAL_PROVISIONAL && LOCAL_PROVISIONAL.some(p => /horizontal/.test(p)));
  assert.match(renderLocalSvg(draft("LOCAL_MINI", "carta-minimal", {}, "horizontal"), { qrValue: "q", view: "bleed" }), /width="156mm" height="106mm"/);
  const title = (titleSize: "s" | "l", font?: "mono") => layoutLocal(draft("LOCAL_MINI", "resenas-moderno", { titleSize, font, emphasis: "qr" }), { qrValue: "q" }).shapes.find(s => s.t === "text" && s.text === "¿Te gustó tu visita?") as Extract<import("../../lib/physical-card/render").Shape, { t: "text" }>;
  assert.ok(title("s").size < title("l").size);
  assert.equal(title("l", "mono").family, "mono");
  assert.equal(title("l").family, "sans");
});

test("el QR crece con el soporte; textos largos se informan en vez de cortarse en silencio", () => {
  const qr = (id: LocalSupportId) => layoutLocal(draft(id, "resenas-premium"), { qrValue: "q" }).zones.qr!.w;
  assert.ok(qr("LOCAL_MINI") < qr("LOCAL_STANDARD") && qr("LOCAL_STANDARD") < qr("LOCAL_XL"));
  const longTitle = "Un título larguísimo que no cabe en el soporte";
  const long = layoutLocal(draft("LOCAL_MINI", "resenas-premium", { title: longTitle, emphasis: "qr" }), { qrValue: "q" });
  assert.ok(long.issues.some(i => i.field === "title"), "QR principal: se informa el recorte");
  // NFC principal (L2.3): el título largo se divide en dos líneas en vez de achicarse hasta recortarse.
  const wrapped = layoutLocal(draft("LOCAL_MINI", "resenas-premium", { title: "Únete a nuestro club de clientes" }, "horizontal"), { qrValue: "q" });
  assert.ok(wrapped.shapes.some(s => s.t === "text" && s.text === "Únete a nuestro") && wrapped.shapes.some(s => s.t === "text" && s.text === "club de clientes"));
});

test("resolución efectiva según el tamaño físico de cada soporte; imágenes sin deformar", () => {
  const images = { logo: { id: "ilogo00001", w: 600, h: 200, scale: 1, x: 0, y: 0 }, photo: { id: "iphoto0001", w: 1200, h: 800, scale: 1, x: 0, y: 0 } };
  const dpi = (id: LocalSupportId) => Object.fromEntries(localImageDpi(draft(id, "promocion-moderno", { images })).map(d => [d.slot, d.dpi]));
  const mini = dpi("LOCAL_MINI"), xl = dpi("LOCAL_XL");
  assert.ok(xl.photo < mini.photo && xl.logo < mini.logo, "el mismo archivo rinde menos ppp en un soporte más grande");
  assert.ok(mini.photo < 300, `foto 1200 px a lo ancho de un Mini: ${mini.photo} ppp (bajo 300)`);
  const l = layoutLocal(draft("LOCAL_STANDARD", "promocion-premium", { images }), { qrValue: "q", urls: { ilogo00001: "data:image/png;base64,AA", iphoto0001: "data:image/jpeg;base64,AA" } });
  for (const s of l.shapes) if (s.t === "image") {
    const img = s.ref === "ilogo00001" ? images.logo : images.photo;
    assert.ok(Math.abs(s.place!.w / s.place!.h - img.w / img.h) < 1e-6, "misma proporción que el archivo");
  }
  assert.ok(layoutLocal(draft("LOCAL_MINI", "propio-minimal", { images: { art: { id: "iart000001", w: 1252, h: 1843, scale: 1, x: 0, y: 0 } } }), { qrValue: "q" }).zones.art);
});

test("borrador: se normaliza lo guardado (formato, plantilla, colores, textos, imágenes) y el SVG escapa textos", () => {
  const d = sanitizeLocalDraft({ support: "LOCAL_GIGANTE", plantilla: "x", design: { business: "<b>Café</b>\n", colors: { accent: "red", text: "#112233" }, images: { logo: { id: "../x", w: 1, h: 1 }, photo: { id: "iphoto0001", w: 100, h: 100, scale: 99 } }, lines: ["a", "b", "c", "d"] } });
  assert.equal(d.support, "LOCAL_MINI"); assert.equal(d.plantilla, "resenas-premium"); assert.equal(d.orientation, "vertical");
  assert.equal(sanitizeLocalDraft({ plantilla: "club", orientation: "horizontal", design: { font: "comic", titleSize: "l" } }).plantilla, "club-moderno", "borradores L2 se conservan");
  assert.deepEqual(sanitizeLocalDraft({ orientation: "diagonal", design: { font: "comic", titleSize: "l" } }).design, { titleSize: "l" });
  assert.equal(d.design.business, "bCafé/b");
  assert.deepEqual(d.design.colors, { text: "#112233" });
  assert.equal(d.design.images?.logo, undefined); assert.equal(d.design.images?.photo?.scale, 3);
  assert.equal(d.design.lines?.length, 3);
  assert.doesNotMatch(renderLocalSvg(draft("LOCAL_MINI", "resenas-premium", { title: "A & <B>" }), { qrValue: "q" }), /<B>/);
});
