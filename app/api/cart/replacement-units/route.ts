// B3.2 · Unidades que el usuario de la sesión puede reponer (sus tarjetas y las mascotas de las que es tutor).
// Solo lectura, requiere sesión, sin caché. No modifica perfiles, chapitas, activaciones ni licencias.
import { NextResponse } from "next/server";
import { cartEnabled } from "../../../../lib/cart/rules";
import { replaceableUnits } from "../../../../lib/cart/ownership";

const noStore = { "Cache-Control": "no-store" };

export async function GET() {
  if (!cartEnabled()) return NextResponse.json({ error: "No disponible." }, { status: 404, headers: noStore });
  const { prismaOwnershipLookup, sessionUserOrNull } = await import("../../../../lib/cart/ownership-prisma");
  const user = await sessionUserOrNull();
  if (!user) return NextResponse.json({ error: "Inicia sesión con la cuenta titular." }, { status: 401, headers: noStore });
  return NextResponse.json({ units: await replaceableUnits(prismaOwnershipLookup, user) }, { status: 200, headers: noStore });
}
