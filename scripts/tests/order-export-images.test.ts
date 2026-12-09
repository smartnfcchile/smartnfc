// C3b.2 · Exportaciones bajo demanda: solo las imágenes de la línea, y para el PNG reducidas a 300 ppp sin ampliar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { designImageIds, imageNeeds, rasterVariant } from "../../lib/orders/export-images";
import { layoutCard } from "../../lib/physical-card/render";
import { studioSides, type StudioDesign } from "../../lib/physical-card/public-design";
import { layoutLocal, sanitizeLocalDraft } from "../../lib/physical-local/design";

const im = (id: string, w: number, h: number, scale = 1) => ({ id, w, h, scale, x: 0, y: 0 });
const marks = (ids: string[]) => Object.fromEntries(ids.map(id => [id, "data:,"]));

test("solo las imágenes que dibuja la línea, con su tamaño impreso a 300 ppp (encuadre incluido)", () => {
  const design = { name: "Ana Ficticia", position: "Cargo", company: "Empresa", images: { logo: im("ilogo", 1800, 600), photo: im("iphoto", 3200, 4000) } } as unknown as StudioDesign;
  const front = imageNeeds(layoutCard(studioSides("retrato", design, marks(designImageIds(design))).front, { qrValue: "https://smartnfc.cl", sample: true }).shapes);
  assert.deepEqual([...front.keys()].sort(), ["ilogo", "iphoto"]);
  const p = front.get("iphoto")!;
  assert.ok(p.w < 600 && p.h < 750 && p.w / p.h > 0.75 && p.w / p.h < 0.85, `foto: ${p.w}×${p.h} px, proporción 4:5`);
  const zoom = imageNeeds(layoutCard(studioSides("retrato", { ...design, images: { photo: im("iphoto", 3200, 4000, 2) } } as unknown as StudioDesign, marks(["iphoto"])).front, { qrValue: "https://smartnfc.cl", sample: true }).shapes).get("iphoto")!;
  assert.ok(zoom.w >= p.w * 1.9, "al acercar el encuadre se necesitan más píxeles");
  // Acrílico: solo el logo (la foto declarada en otra línea no se lee).
  const draft = sanitizeLocalDraft({ support: "LOCAL_MINI", plantilla: "resenas-premium", design: { business: "Café Ficticio", images: { logo: im("ilogo00001", 1800, 600) } } });
  assert.deepEqual([...imageNeeds(layoutLocal(draft, { qrValue: "https://smartnfc.cl", sample: true, urls: marks(["ilogo00001"]) }).shapes).keys()], ["ilogo00001"]);
});

test("PNG: reduce sin ampliar, conserva formato, transparencia y proporción; el original no cambia", async () => {
  const logo = new Uint8Array(await sharp({ create: { width: 1800, height: 600, channels: 4, background: { r: 10, g: 110, b: 180, alpha: 0 } } }).png().toBuffer());
  const copy = logo.slice();
  const small = await rasterVariant(logo, "png", { w: 360, h: 120 });
  const m = await sharp(small).metadata();
  assert.equal(m.format, "png"); assert.equal(m.hasAlpha, true); assert.deepEqual([m.width, m.height], [360, 120]);
  assert.deepEqual(logo, copy, "el original no se modifica");
  assert.equal(await rasterVariant(logo, "png", { w: 4000, h: 2000 }), logo, "si ya alcanza, se usa tal cual (nunca se amplía)");
  const photo = new Uint8Array(await sharp({ create: { width: 3200, height: 4000, channels: 3, background: "#888" } }).jpeg().toBuffer());
  const pm = await sharp(await rasterVariant(photo, "jpeg", { w: 560, h: 700 })).metadata();
  assert.equal(pm.format, "jpeg"); assert.deepEqual([pm.width, pm.height], [560, 700]);
});

test("ruta de exportación: lee una vez solo lo usado; PDF y SVG con el original; sondeo de modo dentro del prefijo", () => {
  const r = readFileSync("app/api/superadmin/orders/lines/[lineId]/export/route.ts", "utf8");
  assert.match(r, /const need = needs\.get\(a\.ref\);\s*\n\s*if \(!need/);
  assert.match(r, /if \(!read\.has\(a\.storageKey\)\) read\.set/);
  assert.match(r, /images\[a\.ref\] = \{ bytes: raw, type \}/);
  assert.match(r, /format === "png" \? await rasterVariant\(raw, type, need\) : raw/);
  const a = readFileSync("app/api/public/orders/assets/route.ts", "utf8");
  assert.doesNotMatch(a, /uploadGrant\("orders\//);
  assert.match(a, /storage\.prefix\)\)\.mode !== "server"/);
});
