// C3b.1 · Cierre de una SUBIDA DIRECTA: el servidor descarga el archivo privado y lo valida (sharp, huella, peso,
// dimensiones, proporción, resolución) antes de marcarlo recibido. Si no es válido, se elimina. Idempotente.
import { NextResponse } from "next/server";
import { ORDER_NUMBER, ordersEnabled } from "../../../../../../lib/orders/rules";

const noStore = { "Cache-Control": "no-store" };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStore });
export async function POST(request: Request) {
  if (!ordersEnabled()) return fail("No disponible.", 404);
  const b = (await request.json().catch(() => ({}))) as { number?: string; sha256?: string };
  const token = /^Bearer ([A-Za-z0-9_-]{20,64})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!ORDER_NUMBER.test(b.number ?? "") || !/^[a-f0-9]{64}$/.test(b.sha256 ?? "") || !token) return fail("Solicitud no válida.", 400);
  const { AssetRejectedError, completeDirectUpload } = await import("../../../../../../lib/orders/service");
  const { StorageUnavailableError, resolveOrderAssetStorage } = await import("../../../../../../lib/orders/asset-storage");
  try {
    const r = await completeDirectUpload(await resolveOrderAssetStorage(), b.number!, token, b.sha256!);
    return NextResponse.json(r, { status: r.duplicate ? 200 : 201, headers: noStore });
  } catch (e) {
    if (e instanceof AssetRejectedError) return fail(e.message, e.status);
    if (e instanceof StorageUnavailableError) return fail("Almacenamiento no disponible.", 503);
    console.error("public-order-asset: cierre de subida fallido");
    return fail("No pudimos validar el archivo. Intenta nuevamente.", 500);
  }
}
