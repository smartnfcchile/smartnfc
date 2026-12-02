import { timingSafeEqual } from "node:crypto";
import { ingestDmcUv } from "../../../../lib/soluciones/dmc-uv-store";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Centralized national DMC refresh. Disabled unless SMARTNFC_DMC_UV_AUTO=1.
// One national query per interval is enforced by ingestDmcUv (advisory lock + attemptedAt).
export async function GET(request: Request) {
  if (process.env.SMARTNFC_DMC_UV_AUTO !== "1" || process.env.SMARTNFC_DMC_UV !== "1") {
    return Response.json({ error: "No disponible." }, { status: 404 });
  }
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") || "";
  const expected = "Bearer " + secret;
  if (!secret || Buffer.byteLength(auth) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  if (!process.env.SMARTNFC_DMC_USER || !process.env.SMARTNFC_DMC_TOKEN) {
    console.error("DMC_UV_CRON_NOT_CONFIGURED");
    return Response.json({ error: "No se pudo completar el proceso." }, { status: 503 });
  }
  try {
    const result = await ingestDmcUv();
    const body = result.status === "updated" ? { status: result.status, stations: result.stations } : { status: result.status };
    return Response.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Previous readings stay in the snapshot; no upstream details are exposed.
    console.error("DMC_UV_CRON_FAILED");
    return Response.json({ error: "No se pudo completar el proceso." }, { status: 503 });
  }
}
