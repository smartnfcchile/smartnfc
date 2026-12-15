import { timingSafeEqual } from "node:crypto";
import { dmcForecastEnabled, ingestDmcUv, ingestDmcUvForecast } from "../../../../lib/soluciones/dmc-uv-store";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Centralized national DMC refresh, two fully independent steps:
// - observed readings (SMARTNFC_DMC_UV_AUTO=1 and SMARTNFC_DMC_UV=1): one query per interval, enforced by
//   ingestDmcUv (advisory lock + attemptedAt);
// - official daily forecast (SMARTNFC_DMC_UV_FORECAST=1): one successful download per day, enforced by
//   ingestDmcUvForecast. A failure in one step never blocks or alters the other.
// Without the forecast switch, behaviour and responses are exactly those of the observed-only route.
export async function GET(request: Request) {
  const observed = process.env.SMARTNFC_DMC_UV_AUTO === "1" && process.env.SMARTNFC_DMC_UV === "1";
  const forecast = dmcForecastEnabled();
  if (!observed && !forecast) return Response.json({ error: "No disponible." }, { status: 404 });
  const secret = process.env.CRON_SECRET;
  const auth = request.headers.get("authorization") || "";
  const expected = "Bearer " + secret;
  if (!secret || Buffer.byteLength(auth) !== Buffer.byteLength(expected) || !timingSafeEqual(Buffer.from(auth), Buffer.from(expected))) {
    return Response.json({ error: "No autorizado." }, { status: 401 });
  }
  const forecastStatus = forecast ? await refreshForecast() : null;
  const withForecast = (body: Record<string, unknown>) => forecastStatus ? { ...body, forecast: forecastStatus } : body;
  if (!observed) {
    return Response.json(withForecast({}), { status: forecastStatus === "failed" ? 503 : 200, headers: { "Cache-Control": "no-store" } });
  }
  if (!process.env.SMARTNFC_DMC_USER || !process.env.SMARTNFC_DMC_TOKEN) {
    console.error("DMC_UV_CRON_NOT_CONFIGURED");
    return Response.json(withForecast({ error: "No se pudo completar el proceso." }), { status: 503 });
  }
  try {
    const result = await ingestDmcUv();
    const body = result.status === "updated" ? { status: result.status, stations: result.stations } : { status: result.status };
    return Response.json(withForecast(body), { headers: { "Cache-Control": "no-store" } });
  } catch {
    // Previous readings stay in the snapshot; no upstream details are exposed.
    console.error("DMC_UV_CRON_FAILED");
    return Response.json(withForecast({ error: "No se pudo completar el proceso." }), { status: 503 });
  }
}

async function refreshForecast() {
  try { return (await ingestDmcUvForecast()).status; } catch {
    // Previously stored forecasts stay valid for their own dates; no upstream details are exposed.
    console.error("DMC_UV_FORECAST_FAILED");
    return "failed" as const;
  }
}
