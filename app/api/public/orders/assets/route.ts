// C3a · Recepción del ORIGINAL de una imagen de un pedido. Exige el permiso temporal entregado al crear el pedido.
// Se valida el contenido real (firma y cabecera), el peso (15 MB) y que coincida con las dimensiones del diseño.
// El archivo va al adaptador aislado (nunca a la base ni a URLs públicas).
// Nota: en Vercel el cuerpo de una función está limitado a 4,5 MB; la persistencia productiva requerirá subida directa
// a un almacenamiento privado (decisión pendiente). El adaptador local se niega a funcionar en Vercel.
import { NextResponse } from "next/server";
import { IMAGE_LIMITS } from "../../../../../lib/images/image-header";
import { ORDER_NUMBER, ordersEnabled } from "../../../../../lib/orders/rules";
import { STUDIO_IMAGE_ID } from "../../../../../lib/physical-card/public-design";
import { checkRateLimit } from "../../../../../lib/rateLimit";

const noStore = { "Cache-Control": "no-store" };
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return null; } };
const fail = (error: string, status: number) => NextResponse.json({ error }, { status, headers: noStore });

export async function POST(request: Request) {
  if (!ordersEnabled()) return fail("No disponible.", 404);
  const origin = request.headers.get("origin");
  if (origin && hostOf(origin) !== request.headers.get("host")) return fail("Origen no permitido.", 403);
  const type = request.headers.get("content-type") ?? "";
  if (type !== "image/png" && type !== "image/jpeg") return fail("Solo se aceptan imágenes PNG o JPG.", 415);
  const number = request.headers.get("x-order-number") ?? "", ref = request.headers.get("x-asset-ref") ?? "";
  const token = /^Bearer ([A-Za-z0-9_-]{20,64})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!ORDER_NUMBER.test(number) || !STUDIO_IMAGE_ID.test(ref) || !token) return fail("Solicitud no válida.", 400);
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (declared > IMAGE_LIMITS.maxBytes) return fail("El archivo supera 15 MB.", 413);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  if (!(await checkRateLimit(ip, "PUBLIC_ORDER_ASSET")).allowed) return fail("Demasiados archivos desde tu conexión. Intenta más tarde.", 429);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > IMAGE_LIMITS.maxBytes) return fail("El archivo supera 15 MB.", 413);
  const { AssetRejectedError, receiveAsset } = await import("../../../../../lib/orders/service");
  const { StorageUnavailableError, getOrderAssetStorage } = await import("../../../../../lib/orders/asset-storage");
  try {
    const r = await receiveAsset(getOrderAssetStorage(), number, token, ref, bytes);
    return NextResponse.json({ ref: r.ref, pending: "pending" in r ? r.pending : undefined }, { status: r.duplicate ? 200 : 201, headers: noStore });
  } catch (e) {
    if (e instanceof AssetRejectedError) return fail(e.message, e.status);
    if (e instanceof StorageUnavailableError) return fail("Por ahora no podemos recibir archivos. Tu pedido quedó registrado y te los pediremos.", 503);
    console.error("public-order-asset: recepción fallida");
    return fail("No pudimos guardar el archivo. Intenta nuevamente.", 500);
  }
}
