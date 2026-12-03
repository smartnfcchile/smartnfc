// B2 · Registro público de solicitudes comerciales de SmartNFC.
// Responde solo { folio } (nunca estado, responsable ni observaciones internas). El folio se entrega únicamente después
// de que la base confirma el guardado. Sin datos personales en los logs.
import { NextResponse } from "next/server";
import { commercialRequestsApiEnabled } from "../../../../content/legal/commercial-requests";
import { createCommercialRequest } from "../../../../lib/commercial-requests/service";
import { prismaCommercialRequestStore } from "../../../../lib/commercial-requests/prisma-store";
import { validateCommercialRequest } from "../../../../lib/commercial-requests/rules";
import { checkRateLimit } from "../../../../lib/rateLimit";

const MAX_BODY = 12_000;
const noStore = { "Cache-Control": "no-store" };
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return null; } };

export async function POST(request: Request) {
  if (!commercialRequestsApiEnabled()) return NextResponse.json({ error: "No disponible." }, { status: 404, headers: noStore });
  const origin = request.headers.get("origin");
  if (origin && hostOf(origin) !== request.headers.get("host")) return NextResponse.json({ error: "Origen no permitido." }, { status: 403, headers: noStore });
  if (!request.headers.get("content-type")?.includes("application/json")) return NextResponse.json({ error: "Formato no válido." }, { status: 415, headers: noStore });
  const text = await request.text();
  if (text.length > MAX_BODY) return NextResponse.json({ error: "Solicitud demasiado extensa." }, { status: 413, headers: noStore });

  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "unknown";
  const [burst, daily] = [await checkRateLimit(ip, "COMMERCIAL_REQUEST"), await checkRateLimit(ip, "COMMERCIAL_REQUEST_DAILY")];
  if (!burst.allowed || !daily.allowed) return NextResponse.json({ error: "Recibimos muchas solicitudes desde tu conexión. Intenta más tarde." }, { status: 429, headers: noStore });

  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "Formato no válido." }, { status: 400, headers: noStore }); }
  const v = validateCommercialRequest(body);
  if (!v.ok) return NextResponse.json({ errors: v.errors }, { status: 400, headers: noStore });

  try {
    const { folio, duplicate } = await createCommercialRequest(prismaCommercialRequestStore, v.value);
    return NextResponse.json({ folio }, { status: duplicate ? 200 : 201, headers: noStore });
  } catch {
    console.error("commercial-request: registro fallido");
    return NextResponse.json({ error: "No pudimos registrar tu solicitud." }, { status: 500, headers: noStore });
  }
}
