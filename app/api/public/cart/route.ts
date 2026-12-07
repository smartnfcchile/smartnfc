// B3.1/B3.2 · Cálculo del carrito en servidor. Recibe { items: [{ id, quantity, options }], delivery?, replacementUnits? }
// y devuelve precios, tramos, personalización, entrega y requisitos desde el catálogo aprobado. No guarda nada, no crea
// pedidos, no cobra y NO recibe datos del comprador (nombre, correo, teléfono, dirección y facturación no se envían).
// La titularidad de una reposición solo se verifica con la sesión existente (lectura).
import { NextResponse } from "next/server";
import { cartEnabled, priceCart, validateCartInput, type RequirementContext } from "../../../../lib/cart/rules";
import { verifyOwnership, type ReplacementKind } from "../../../../lib/cart/ownership";

const MAX_BODY = 4_000;
const noStore = { "Cache-Control": "no-store" };
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return null; } };

async function ownershipContext(raw: unknown): Promise<RequirementContext> {
  const sel = (raw && typeof raw === "object" ? raw : null) as Partial<Record<ReplacementKind, unknown>> | null;
  if (!sel || (!sel.card && !sel.pet)) return {};
  const { prismaOwnershipLookup, sessionUserOrNull } = await import("../../../../lib/cart/ownership-prisma");
  const user = await sessionUserOrNull();
  if (!user) return {};
  const [card, pet] = await Promise.all([
    sel.card ? verifyOwnership(prismaOwnershipLookup, user, "card", sel.card) : false,
    sel.pet ? verifyOwnership(prismaOwnershipLookup, user, "pet", sel.pet) : false,
  ]);
  return { ownershipVerified: { card, pet } };
}

export async function POST(request: Request) {
  if (!cartEnabled()) return NextResponse.json({ error: "No disponible." }, { status: 404, headers: noStore });
  const origin = request.headers.get("origin");
  if (origin && hostOf(origin) !== request.headers.get("host")) return NextResponse.json({ error: "Origen no permitido." }, { status: 403, headers: noStore });
  if (!request.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ error: "Formato no válido." }, { status: 415, headers: noStore });
  const text = await request.text();
  if (text.length > MAX_BODY) return NextResponse.json({ error: "Carrito demasiado extenso." }, { status: 413, headers: noStore });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "Formato no válido." }, { status: 400, headers: noStore }); }
  const v = validateCartInput(body);
  if (!v.ok) return NextResponse.json({ errors: v.errors }, { status: 400, headers: noStore });
  const ctx = await ownershipContext((body as { replacementUnits?: unknown }).replacementUnits);
  // D1 · Modalidades según la configuración vigente (Superadmin). Sin base disponible: valores por defecto (retiro y local
  // deshabilitados). La comuna solo se usa para la cobertura del despacho local; no se guarda ni se registra.
  const deliveryOptions = await import("../../../../lib/orders/delivery-service").then(m => m.loadDeliveryOptions()).catch(() => undefined);
  return NextResponse.json({ cart: priceCart(v.items, { delivery: v.delivery, commune: v.commune, ctx, deliveryOptions }) }, { status: 200, headers: noStore });
}
