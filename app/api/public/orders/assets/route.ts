// C3a/C3b.1 · Recepción de la VERSIÓN DE PRODUCCIÓN de una imagen de pedido (modo «server»: adaptador local).
// Exige el permiso temporal del pedido y la huella SHA-256 declarada. Antes de guardarlo se valida con sharp (contenido
// real, decodificación, dimensiones, orientación), huella, peso y proporción del diseño. Nunca en la base ni en URLs.
import { NextResponse } from "next/server";
import { IMAGE_LIMITS } from "../../../../../lib/images/image-header";
import { ORDER_NUMBER, ordersEnabled } from "../../../../../lib/orders/rules";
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
  const number = request.headers.get("x-order-number") ?? "", sha = request.headers.get("x-asset-sha256") ?? "";
  const token = /^Bearer ([A-Za-z0-9_-]{20,64})$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!ORDER_NUMBER.test(number) || !/^[a-f0-9]{64}$/.test(sha) || !token) return fail("Solicitud no válida.", 400);
  if (Number(request.headers.get("content-length") ?? "0") > IMAGE_LIMITS.maxBytes) return fail("El archivo supera 15 MB.", 413);
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  if (!(await checkRateLimit(ip, "PUBLIC_ORDER_ASSET")).allowed) return fail("Demasiados archivos desde tu conexión. Intenta más tarde.", 429);
  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.length > IMAGE_LIMITS.maxBytes) return fail("El archivo supera 15 MB.", 413);
  const { AssetRejectedError, receiveAsset } = await import("../../../../../lib/orders/service");
  const { StorageUnavailableError, assetKey, resolveOrderAssetStorage } = await import("../../../../../lib/orders/asset-storage");
  try {
    const storage = await resolveOrderAssetStorage();
    // C3b.2 · Sondeo del modo con una ruta válida del PROPIO prefijo del entorno (en Preview, `orders/` está fuera de alcance).
    if (storage.uploadGrant(assetKey("probe00000", "0".repeat(64), "image/png", storage.prefix)).mode !== "server") return fail("Este almacenamiento recibe archivos por subida directa.", 409);
    const r = await receiveAsset(storage, number, token, sha, bytes);
    return NextResponse.json(r, { status: r.duplicate ? 200 : 201, headers: noStore });
  } catch (e) {
    if (e instanceof AssetRejectedError) return fail(e.message, e.status);
    if (e instanceof StorageUnavailableError) return fail("Por ahora no podemos recibir archivos. Tu pedido quedó registrado y te los pediremos.", 503);
    console.error("public-order-asset: recepción fallida");
    return fail("No pudimos guardar el archivo. Intenta nuevamente.", 500);
  }
}
