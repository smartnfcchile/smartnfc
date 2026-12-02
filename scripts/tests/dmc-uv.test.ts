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
