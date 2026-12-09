// C3b.1 · Archivos de una línea de pedido GENERADOS BAJO DEMANDA (no se almacenan): PDF, SVG o PNG a 300 ppp, con el
// dibujador común y las versiones de producción recibidas. Solo SUPERADMIN, sin caché. Mientras exista cualquier bloqueo
// de fabricación (pago, QR definitivo, revisión, resolución…) el archivo lleva QR DE MUESTRA y se nombra «MUESTRA».
import { NextResponse } from "next/server";
import { chunkedStream } from "../../../../../../../lib/orders/stream";
// C3b.2 · Exportaciones en flujo continuo: un PDF/SVG con originales puede superar 4,5 MB.
const streamOf = (b: Uint8Array | ArrayBuffer | Buffer) => chunkedStream(b instanceof Uint8Array ? b : new Uint8Array(b));
import sharp from "sharp";
import { requireSuperAdmin } from "../../../../../../../lib/permissions";
import { prisma } from "../../../../../../../lib/prisma";
import { resolveOrderAssetStorage } from "../../../../../../../lib/orders/asset-storage";
import { blockersOf, getOrder } from "../../../../../../../lib/orders/service";
import { choiceFromOptions, sanitizeStudioDesign, studioSides } from "../../../../../../../lib/physical-card/public-design";
import { layoutCard, renderCardSvg } from "../../../../../../../lib/physical-card/render";
import { designImageIds, imageNeeds, rasterVariant } from "../../../../../../../lib/orders/export-images";
import { renderCardPdf, renderShapesPdf, type PdfImages } from "../../../../../../../lib/physical-card/render-pdf";
import { layoutLocal, localFormatOf, renderLocalSvg } from "../../../../../../../lib/physical-local/design";
import { isLocalProduct, localDraftOf, sanitizeLocalLineDesign } from "../../../../../../../lib/physical-local/order";

export async function GET(request: Request, { params }: { params: Promise<{ lineId: string }> }) {
  try { await requireSuperAdmin(); } catch { return NextResponse.json({ error: "No autorizado." }, { status: 403 }); }
  const { lineId } = await params;
  const q = new URL(request.url).searchParams;
  const format = q.get("format"), face = q.get("side") === "back" ? "back" : "front";
  if (!/^[a-z0-9]{10,40}$/i.test(lineId) || !["pdf", "svg", "png"].includes(format ?? "")) return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
  const line = await prisma.publicOrderLine.findUnique({ where: { id: lineId }, select: { orderId: true, position: true, options: true, design: true, productId: true } });
  const order = line ? await getOrder(line.orderId) : null;
  // L3 · Soporte de acrílico: mismo dibujador que Studio Local, en su tamaño físico (no CR80).
  const local = line && isLocalProduct(line.productId) ? sanitizeLocalLineDesign(line.design) : null;
  const design = line && !isLocalProduct(line.productId) ? sanitizeStudioDesign(line.design) : null;
  if (!line || !order || (!design && !local)) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const sample = blockersOf(order).length > 0; // QR definitivo solo sin bloqueos (C3b posterior)
  const opts = { qrValue: "https://smartnfc.cl", sample };
  const draft = local && isLocalProduct(line.productId) ? localDraftOf(line.productId, line.options as Record<string, string>, local) : null;
  const plantilla = choiceFromOptions(line.options as Record<string, string>).plantilla;
  // C3b.2 · Trazado previo con marcadores: qué imágenes dibuja ESTA línea (y esta cara) y a qué tamaño impreso. Solo
  // esos archivos se leen del almacenamiento, cada uno una vez; el PNG los recibe reducidos a 300 ppp (PDF/SVG: original).
  const marks = Object.fromEntries(designImageIds(draft ? local : design).map(id => [id, "data:,"]));
  const needs = imageNeeds(draft ? layoutLocal(draft, { ...opts, urls: marks }).shapes : layoutCard(studioSides(plantilla, design!, marks)[face], opts).shapes);
  const storage = await resolveOrderAssetStorage();
  const images: PdfImages = {}, urls: Record<string, string> = {}, read = new Map<string, Buffer | null>();
  for (const a of order.assets) {
    const need = needs.get(a.ref);
    if (!need || a.status !== "RECEIVED" || !a.storageKey || !a.mimeType) continue;
    if (!read.has(a.storageKey)) read.set(a.storageKey, await storage.get(a.storageKey));
    const bytes = read.get(a.storageKey);
    if (!bytes) continue;
    const type = a.mimeType === "image/png" ? "png" : "jpeg", raw = new Uint8Array(bytes);
    images[a.ref] = { bytes: raw, type };
    const shown = format === "png" ? await rasterVariant(raw, type, need) : raw;
    urls[a.ref] = `data:${a.mimeType};base64,${Buffer.from(shown).toString("base64")}`;
  }
  const name = draft ? `${sample ? "MUESTRA-" : ""}${order.number}-soporte${line.position + 1}-${draft.support.replace("LOCAL_", "").toLowerCase()}` : `${sample ? "MUESTRA-" : ""}${order.number}-tarjeta${line.position + 1}-${face === "front" ? "frente" : "reverso"}`;
  const headers = (type: string, ext: string) => ({ "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename="${name}.${ext}"` });
  let svg: string;
  if (draft) {
    const f = localFormatOf(draft.support, draft.orientation);
    if (format === "pdf") return new NextResponse(streamOf(await renderShapesPdf([layoutLocal(draft, opts).shapes], f, { title: name, images, subject: `Soporte SmartNFC ${f.label} (${f.trimW} × ${f.trimH} mm, medidas provisionales) con ${f.bleed} mm de sangrado` })), { headers: headers("application/pdf", "pdf") });
    svg = renderLocalSvg(draft, { ...opts, urls, view: "bleed", idPrefix: "x" });
  } else {
    const side = studioSides(plantilla, design!, urls)[face];
    if (format === "pdf") return new NextResponse(streamOf(await renderCardPdf([side], { ...opts, images, title: name })), { headers: headers("application/pdf", "pdf") });
    svg = renderCardSvg(side, { ...opts, view: "bleed", idPrefix: "x" });
  }
  if (format === "svg") return new NextResponse(chunkedStream(svg), { headers: { ...headers("image/svg+xml", "svg"), "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'" } });
  // Tamaño físico exacto a 300 ppp (el lienzo SVG se mide en milímetros).
  const mm = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(svg);
  const px = (v: string) => Math.round((Number(v) / 25.4) * 300);
  // L3 · Con densidad 300, librsvg rasteriza los mm del SVG a ~1250 ppp: en los soportes (mucho más grandes que la tarjeta)
  // superaría el límite de píxeles. Densidad 147 ≈ 300 ppp; luego se ajusta al tamaño exacto. La tarjeta no cambia.
  const png = await sharp(Buffer.from(svg), { density: draft ? 147 : 300, limitInputPixels: 40_000_000 }).resize(mm ? { width: px(mm[1]), height: px(mm[2]), fit: "fill" } : { width: 1082 }).png().toBuffer();
  return new NextResponse(streamOf(png), { headers: headers("image/png", "png") });
}
