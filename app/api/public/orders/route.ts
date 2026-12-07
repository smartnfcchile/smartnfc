// C3a · Pedido como invitado SIN PAGO. Apagado por defecto (ORDERS_ENABLED). Recalcula todo en el servidor (precios,
// tramos, entrega, diseños) y guarda el pedido para confirmación manual de SmartNFC. Responde solo el número, el
// permiso temporal para subir las imágenes de producción y los archivos pendientes (uno por SHA-256). Sin datos personales en los logs.
import { NextResponse } from "next/server";
import { cartEnabled } from "../../../../lib/cart/rules";
import { ORDER_MAX_BODY, ordersEnabled, validateOrderInput } from "../../../../lib/orders/rules";
import { checkRateLimit } from "../../../../lib/rateLimit";

const noStore = { "Cache-Control": "no-store" };
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return null; } };

export async function POST(request: Request) {
  if (!ordersEnabled() || !cartEnabled()) return NextResponse.json({ error: "No disponible." }, { status: 404, headers: noStore });
  const origin = request.headers.get("origin");
  if (origin && hostOf(origin) !== request.headers.get("host")) return NextResponse.json({ error: "Origen no permitido." }, { status: 403, headers: noStore });
  if (!request.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ error: "Formato no válido." }, { status: 415, headers: noStore });
  const text = await request.text();
  if (text.length > ORDER_MAX_BODY) return NextResponse.json({ error: "Pedido demasiado extenso." }, { status: 413, headers: noStore });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const [burst, daily] = [await checkRateLimit(ip, "PUBLIC_ORDER"), await checkRateLimit(ip, "PUBLIC_ORDER_DAILY")];
  if (!burst.allowed || !daily.allowed) return NextResponse.json({ error: "Recibimos muchos pedidos desde tu conexión. Intenta más tarde." }, { status: 429, headers: noStore });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "Formato no válido." }, { status: 400, headers: noStore }); }
  let deliveryOptions;
  try { deliveryOptions = await (await import("../../../../lib/orders/delivery-service")).loadDeliveryOptions(); }
  catch { return NextResponse.json({ error: "No pudimos registrar tu pedido. Intenta nuevamente." }, { status: 503, headers: noStore }); }
  const v = validateOrderInput(body, deliveryOptions);
  if (!v.ok) return NextResponse.json({ errors: v.errors, fields: v.fields }, { status: 400, headers: noStore });
  try {
    const { createOrder } = await import("../../../../lib/orders/service");
    const { resolveOrderAssetStorage } = await import("../../../../lib/orders/asset-storage");
    const r = await createOrder(v.order, await resolveOrderAssetStorage());
    return NextResponse.json(r, { status: r.duplicate ? 200 : 201, headers: noStore });
  } catch {
    console.error("public-order: registro fallido");
    return NextResponse.json({ error: "No pudimos registrar tu pedido. No se guardó nada; intenta nuevamente." }, { status: 500, headers: noStore });
  }
}
