import "./helpers/test-database";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dmcBand, dmcDate, dmcQuality, parseDmcUv, selectDmcStation } from "../../lib/soluciones/dmc-uv";

const now = Date.parse("2026-12-01T17:45:00Z");
const sample = (fecha: string, hora: string, indiceUV: string) => ({ fecha, hora, indiceUV });
const arica = {
  estacion: { codigoNacional: "180005", nombreEstacion: "Arica (Universidad de TarapacÃ¡ - RadiaciÃ³n UV)", latitud: "-18.48", longitud: "-70,31", altura: "58" },
  indiceUV: [
    sample("01-12-2026", "17:20:00", "7"), sample("26-11-2026", "10:00:00", "0"),
    sample("01-12-2026", "17:50:00", "18"), sample("31-11-2026", "17:25:00", "12"),
    sample("01-12-2026", "17:25:00", ""), sample("01-12-2026", "17:30:00", "-1"),
  ],
};

test("conserva la última medición UTC válida sin depender del orden", () => {
  const [station] = parseDmcUv({ datosRecientes: [arica] }, now);
  assert.equal(station.name, "Arica (Universidad de Tarapacá - Radiación UV)");
  assert.equal(station.longitude, -70.31);
  assert.deepEqual(station.reading, { value: 7, at: "2026-12-01T17:20:00Z" });
  const hour = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit" });
  assert.equal(hour.format(new Date(station.reading!.at)), "14:20");
  assert.equal(dmcDate("2026-11-31"), false);
});

test("distingue medición reciente, cero antiguo y dato ausente", () => {
  assert.equal(dmcQuality({ value: 0, at: new Date(now - 30 * 60_000).toISOString() }, now), "recent");
  assert.equal(dmcQuality({ value: 0, at: new Date(now - 30 * 60_000 - 1).toISOString() }, now), "stale");
  assert.equal(dmcQuality(null, now), "missing");
  assert.equal(parseDmcUv({ datosRecientes: [{ ...arica, indiceUV: [] }] }, now)[0].reading, null);
});

test("clasifica bordes y descarta una estación fuera de cobertura", () => {
  assert.deepEqual([0, 2, 3, 5, 6, 7, 8, 10, 11, 14.4].map(dmcBand), [0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  const stations = parseDmcUv({ datosRecientes: [arica] }, now);
  assert.equal(selectDmcStation(stations, -18.48, -70.31, null)?.station.code, "180005");
  assert.equal(selectDmcStation(stations, -27.12, -109.35, null), null);
  assert.equal(selectDmcStation(stations, -18.48, -70.31, 600), null);
});



import { validateCampaignContent } from "../../lib/soluciones/campaign-content";
import { newCampaignBlock } from "../../lib/soluciones/campaign-editor";

test("valida estaciones y mantiene el índice estimado separado y fechado", () => {
  const block = newCampaignBlock("uv-dmc", "dmc");
  const content = (value: unknown) => ({
    schemaVersion: 1, design: { name: "UV", color: "#123456", font: "system", style: "clean" },
    blocks: [value], variants: [],
  });
  assert.deepEqual(validateCampaignContent(content(block)).blocks, [block]);
  assert.doesNotThrow(() => validateCampaignContent(content({ ...block, mode: "fixed", stationCode: "180005", dailyDate: "2026-12-01", dailyIndex: 0 })));
  assert.throws(() => validateCampaignContent(content({ ...block, mode: "fixed" })));
  assert.throws(() => validateCampaignContent(content({ ...block, dailyIndex: 7 })));
  assert.throws(() => validateCampaignContent(content({ ...block, dailyDate: "2026-11-31", dailyIndex: 7 })));
});

test("permite retirar el índice estimado sin convertirlo en cero", () => {
  const block = newCampaignBlock("uv-dmc", "dmc");
  const content = (value: unknown) => ({
    schemaVersion: 1, design: { name: "UV", color: "#123456", font: "system", style: "clean" },
    blocks: [value], variants: [],
  });
  const pending = validateCampaignContent(content({ ...block, dailyDate: "2026-12-01" })).blocks[0];
  assert.equal("dailyIndex" in pending, false);
  const zero = validateCampaignContent(content({ ...block, dailyDate: "2026-12-01", dailyIndex: 0 })).blocks[0];
  assert.equal(zero.type === "uv-dmc" && zero.dailyIndex, 0);
  for (const invalid of ["", null, -1, Number.NaN, "9"]) {
    assert.throws(() => validateCampaignContent(content({ ...block, dailyDate: "2026-12-01", dailyIndex: invalid })));
  }
  assert.throws(() => validateCampaignContent(content({ ...block, dailyDate: "" })));
});

test("muestra nombres amigables y ordenados sin alterar los códigos", async () => {
  const { dmcStationLabel, dmcStationOptions } = await import("../../lib/soluciones/dmc-uv");
  assert.equal(dmcStationLabel("Mataveri  Isla de Pascua Ap."), "Mataveri Isla de Pascua Aeropuerto");
  assert.equal(dmcStationLabel("Vallenar, Ad."), "Vallenar, Aeródromo");
  assert.equal(dmcStationLabel("Quinta Normal, Santiago"), "Quinta Normal, Santiago");
  const station = (code: string, name: string) => ({ code, name, latitude: 0, longitude: 0, altitude: 0, reading: null });
  assert.deepEqual(dmcStationOptions([station("2", "Valdivia"), station("1", "Ángeles")]).map(o => o.code), ["1", "2"]);
});

test("intervalo DMC configurable con mínimo de 15 minutos", async () => {
  const { dmcIntervalMs } = await import("../../lib/soluciones/dmc-uv");
  assert.equal(dmcIntervalMs(undefined), 15 * 60_000);
  assert.equal(dmcIntervalMs("30"), 30 * 60_000);
  for (const value of ["5", "0", "-1", "abc", "1.5", ""]) assert.equal(dmcIntervalMs(value), 15 * 60_000);
  assert.equal(dmcIntervalMs("9999"), 1440 * 60_000);
});

test("la ruta cron DMC queda desactivada por defecto y protegida", async () => {
  const { GET } = await import("../../app/api/cron/dmc-uv/route");
  const keys = ["SMARTNFC_DMC_UV_AUTO", "SMARTNFC_DMC_UV", "CRON_SECRET", "SMARTNFC_DMC_USER", "SMARTNFC_DMC_TOKEN"] as const;
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const call = (auth?: string) => GET(new Request("http://127.0.0.1/api/cron/dmc-uv", auth ? { headers: { authorization: auth } } : {}));
  try {
    for (const key of keys) delete process.env[key];
    assert.equal((await call()).status, 404);
    Object.assign(process.env, { SMARTNFC_DMC_UV_AUTO: "1", SMARTNFC_DMC_UV: "1", CRON_SECRET: "test-only-cron-secret" });
    assert.equal((await call()).status, 401);
    assert.equal((await call("Bearer otro")).status, 401);
    const missing = await call("Bearer test-only-cron-secret");
    assert.equal(missing.status, 503);
    assert.doesNotMatch(await missing.text(), /DMC_USER|TOKEN|meteochile/i);
  } finally {
    for (const key of keys) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
  }
});

const sur = [
  { code: "410005", name: "El Tepual  Puerto Montt Ap.", latitude: -41.447499, longitude: -73.095833, altitude: 90, reading: null },
  { code: "390026", name: "Valdivia", latitude: -39.813888, longitude: -73.248055, altitude: 14, reading: null },
];
const at = (latitude: number, longitude: number) => ({ status: "located" as const, latitude, longitude });

test("selección real en Puerto Montt dentro de 35 km y estación más cercana fuera de cobertura", async () => {
  const { nearestDmcStation } = await import("../../lib/soluciones/dmc-uv");
  assert.equal(selectDmcStation(sur, -41.4693, -72.9424, null)?.station.code, "410005");
  assert.ok(Math.abs(selectDmcStation(sur, -41.4693, -72.9424, null)!.km - 13) < 0.5);
  // Castro, Chiloé: ~120 km. Not representative, but the nearest station is still reported.
  assert.equal(selectDmcStation(sur, -42.48, -73.76, null), null);
  assert.equal(nearestDmcStation(sur, -42.48, -73.76, null)?.station.code, "410005");
  assert.equal(nearestDmcStation([], -41, -73, null), null);
});

test("ubicación: máximo dos solicitudes, segunda solo fuera de cobertura y errores diferenciados", async () => {
  const { locateDmcStation, dmcGeoMessages } = await import("../../lib/soluciones/dmc-uv");
  const run = async (...results: Awaited<ReturnType<Parameters<typeof locateDmcStation>[1]>>[]) => {
    let calls = 0, retries = 0;
    const result = await locateDmcStation(sur, async () => results[calls++], () => retries++);
    return { result, calls, retries };
  };
  const inside = await run(at(-41.4693, -72.9424));
  assert.deepEqual([inside.result.kind, inside.calls, inside.retries], ["match", 1, 0]);
  const fixed = await run(at(-33.44, -70.65), at(-41.4693, -72.9424));
  assert.deepEqual([fixed.result.kind, fixed.calls, fixed.retries], ["match", 2, 1]);
  const outside = await run(at(-42.48, -73.76), at(-42.48, -73.76));
  assert.equal(outside.calls, 2);
  assert.ok(outside.result.kind === "outside" && outside.result.code === "410005" && outside.result.km > 35);
  assert.equal("latitude" in outside.result, false);
  const secondFails = await run(at(-42.48, -73.76), { status: "timeout" });
  assert.deepEqual([secondFails.result.kind, secondFails.calls], ["outside", 2]);
  for (const status of ["blocked", "denied", "timeout", "inaccurate", "unsupported", "unavailable"] as const) {
    const failed = await run({ status });
    assert.deepEqual([failed.result, failed.calls], [{ kind: "failure", status }, 1]);
  }
  assert.equal(new Set(Object.values(dmcGeoMessages)).size, 6);
});

test("cron: un único reintento ante conexión cerrada y ninguno ante otros errores", async () => {
  const { retryOnClosedConnection, isClosedConnectionError } = await import("../../lib/soluciones/dmc-uv-store");
  const closed = Object.assign(new Error("Server has closed the connection."), { code: "P1017" });
  assert.equal(isClosedConnectionError(closed), true);
  assert.equal(isClosedConnectionError(new Error("Error in PostgreSQL connection: Error { kind: Closed, cause: None }")), true);
  assert.equal(isClosedConnectionError(new Error("Respuesta DMC inválida")), false);
  let calls = 0;
  assert.equal(await retryOnClosedConnection(async () => { if (calls++ === 0) throw closed; return "ok"; }), "ok");
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(retryOnClosedConnection(async () => { calls++; throw closed; }));
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(retryOnClosedConnection(async () => { calls++; throw new Error("otro"); }));
  assert.equal(calls, 1);
});
