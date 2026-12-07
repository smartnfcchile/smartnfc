// C3a · Original de una imagen de pedido. Solo SUPERADMIN; sin caché, sin URL pública y sin interpretación de contenido.
import { NextResponse } from "next/server";
import { requireSuperAdmin } from "../../../../../../lib/permissions";
import { resolveOrderAssetStorage } from "../../../../../../lib/orders/asset-storage";
import { readAsset } from "../../../../../../lib/orders/service";
import { chunkedStream, privateDownloadHeaders } from "../../../../../../lib/orders/stream";

export async function GET(request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  try { await requireSuperAdmin(); } catch { return NextResponse.json({ error: "No autorizado." }, { status: 403 }); }
  const { assetId } = await params;
  if (!/^[a-z0-9]{8,40}$/i.test(assetId)) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const a = await readAsset(await resolveOrderAssetStorage(), assetId).catch(() => null);
  if (!a) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const download = new URL(request.url).searchParams.get("descargar") === "1";
  // C3b.2 · Flujo continuo: originales de hasta 15 MB sin cargarlos completos en la respuesta.
  const body = a.body instanceof Uint8Array ? chunkedStream(a.body) : a.body;
  return new NextResponse(body, { headers: privateDownloadHeaders(a.mimeType, `${download ? "attachment" : "inline"}; filename="${a.name}"`, a.body instanceof Uint8Array ? a.body.length : undefined) });
}
