import { clientIp, registerPublicScan, scanSource } from "../../../../lib/pet/public";
import { petAvailable } from "../../../../lib/pet/flags";

// Registro de lecturas de la ficha pública. Responde siempre 204, haya o no registrado la lectura,
// para no revelar si un código existe.
export async function POST(request: Request) {
  if (!(await petAvailable())) return new Response(null, { status: 404 });
  if (request.headers.get("sec-purpose")?.includes("prefetch") || request.headers.get("purpose") === "prefetch") return new Response(null, { status: 204 });
  try {
    const body = await request.json() as { code?: unknown; s?: unknown };
    if (typeof body?.code === "string") await registerPublicScan(body.code, clientIp(request.headers), scanSource(body.s));
  } catch {
    // Cuerpo inválido o error interno: misma respuesta neutral.
  }
  return new Response(null, { status: 204 });
}
