// C3b.1 · Archivos de una línea de pedido GENERADOS BAJO DEMANDA (no se almacenan): PDF, SVG o PNG a 300 ppp, con el
// dibujador común y las versiones de producción recibidas. Solo SUPERADMIN, sin caché. Mientras exista cualquier bloqueo
// de fabricación (pago, QR definitivo, revisión, resolución…) el archivo lleva QR DE MUESTRA y se nombra «MUESTRA».
import { NextResponse } from "next/server";
import sharp from "sharp";
import { requireSuperAdmin } from "../../../../../../../lib/permissions";
import { prisma } from "../../../../../../../lib/prisma";
import { resolveOrderAssetStorage } from "../../../../../../../lib/orders/asset-storage";
import { blockersOf, getOrder } from "../../../../../../../lib/orders/service";
import { choiceFromOptions, sanitizeStudioDesign, studioSides } from "../../../../../../../lib/physical-card/public-design";
import { renderCardSvg } from "../../../../../../../lib/physical-card/render";
import { renderCardPdf, type PdfImages } from "../../../../../../../lib/physical-card/render-pdf";

export async function GET(request: Request, { params }: { params: Promise<{ lineId: string }> }) {
  try { await requireSuperAdmin(); } catch { return NextResponse.json({ error: "No autorizado." }, { status: 403 }); }
  const { lineId } = await params;
  const q = new URL(request.url).searchParams;
  const format = q.get("format"), face = q.get("side") === "back" ? "back" : "front";
  if (!/^[a-z0-9]{10,40}$/i.test(lineId) || !["pdf", "svg", "png"].includes(format ?? "")) return NextResponse.json({ error: "Solicitud no válida." }, { status: 400 });
  const line = await prisma.publicOrderLine.findUnique({ where: { id: lineId }, select: { orderId: true, position: true, options: true, design: true } });
  const order = line ? await getOrder(line.orderId) : null;
  const design = line ? sanitizeStudioDesign(line.design) : null;
  if (!line || !order || !design) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const storage = await resolveOrderAssetStorage();
  const images: PdfImages = {}, urls: Record<string, string> = {};
  for (const a of order.assets) {
    if (a.status !== "RECEIVED" || !a.storageKey || !a.mimeType) continue;
    const bytes = await storage.get(a.storageKey);
    if (!bytes) continue;
    images[a.ref] = { bytes: new Uint8Array(bytes), type: a.mimeType === "image/png" ? "png" : "jpeg" };
    urls[a.ref] = `data:${a.mimeType};base64,${bytes.toString("base64")}`;
  }
  const sides = studioSides(choiceFromOptions(line.options as Record<string, string>).plantilla, design, urls);
  const side = sides[face];
  const sample = blockersOf(order).length > 0; // QR definitivo solo sin bloqueos (C3b posterior)
  const opts = { qrValue: "https://smartnfc.cl", sample };
  const name = `${sample ? "MUESTRA-" : ""}${order.number}-tarjeta${line.position + 1}-${face === "front" ? "frente" : "reverso"}`;
  const headers = (type: string, ext: string) => ({ "Content-Type": type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Disposition": `attachment; filename="${name}.${ext}"` });
  if (format === "pdf") return new NextResponse(new Uint8Array(await renderCardPdf([side], { ...opts, images, title: name })), { headers: headers("application/pdf", "pdf") });
  const svg = renderCardSvg(side, { ...opts, view: "bleed", idPrefix: "x" });
  if (format === "svg") return new NextResponse(svg, { headers: { ...headers("image/svg+xml", "svg"), "Content-Security-Policy": "default-src 'none'; img-src data:; style-src 'unsafe-inline'" } });
  // Tamaño físico exacto a 300 ppp (el lienzo SVG se mide en milímetros).
  const mm = /width="([\d.]+)mm" height="([\d.]+)mm"/.exec(svg);
  const px = (v: string) => Math.round((Number(v) / 25.4) * 300);
  const png = await sharp(Buffer.from(svg), { density: 300, limitInputPixels: 40_000_000 }).resize(mm ? { width: px(mm[1]), height: px(mm[2]), fit: "fill" } : { width: 1082 }).png().toBuffer();
  return new NextResponse(new Uint8Array(png), { headers: headers("image/png", "png") });
}
