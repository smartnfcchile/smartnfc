// C3a · Original de una imagen de pedido. Solo SUPERADMIN; sin caché, sin URL pública y sin interpretación de contenido.
import { NextResponse } from "next/server";
import { requireSuperAdmin } from "../../../../../../lib/permissions";
import { resolveOrderAssetStorage } from "../../../../../../lib/orders/asset-storage";
import { readAsset } from "../../../../../../lib/orders/service";

export async function GET(request: Request, { params }: { params: Promise<{ assetId: string }> }) {
  try { await requireSuperAdmin(); } catch { return NextResponse.json({ error: "No autorizado." }, { status: 403 }); }
  const { assetId } = await params;
  if (!/^[a-z0-9]{8,40}$/i.test(assetId)) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const a = await readAsset(await resolveOrderAssetStorage(), assetId).catch(() => null);
  if (!a) return NextResponse.json({ error: "No encontrado." }, { status: 404 });
  const download = new URL(request.url).searchParams.get("descargar") === "1";
  return new NextResponse(new Uint8Array(a.bytes), { headers: {
    "Content-Type": a.mimeType, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'", "Content-Disposition": `${download ? "attachment" : "inline"}; filename="${a.name}"`,
  } });
}
