import "./helpers/test-database";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { validateCampaignContent } from "../../lib/soluciones/campaign-content";
import {
  dmcForecastChoice, dmcForecastIndex, dmcForecastToday, dmcLocalDay, mergeDmcForecast, parseDmcForecast, readDmcForecastJson,
  resolveDmcForecastDate, type DmcForecast,
} from "../../lib/soluciones/dmc-uv-forecast";
import { dmcForecastLocalities, dmcForecastLocality } from "../../lib/soluciones/dmc-uv-forecast-localities";

// Real DMC file downloaded on 2026-12-13 (generated 20261213: Monday 14 to Wednesday 16).
const fixture = readFileSync(new URL("./fixtures/dmc-pronraduv-20261213.txt", import.meta.url), "utf8");
const today = "2026-12-14";
const entry = (code: string, date: string, value: number, generatedOn = "2026-12-13") => ({ code, date, value, generatedOn });
const forecastOf = (...entries: ReturnType<typeof entry>[]): DmcForecast => ({ generatedOn: "2026-12-13", fetchedAt: "2026-12-14T03:35:00.000Z", entries });

test("parses the real DMC file as data: 74 curated localities × 3 days in the real horizon", () => {
  const parsed = parseDmcForecast(fixture, today);
  assert.equal(parsed.generatedOn, "2026-12-13");
  assert.deepEqual(parsed.unknown, []);
  assert.equal(new Set(parsed.entries.map(item => item.code)).size, 74);
  assert.equal(parsed.entries.length, 222);
  assert.deepEqual(parsed.entries.filter(item => item.code === "SCVD").map(item => item.date), ["2026-12-14", "2026-12-15", "2026-12-16"]);
  assert.ok(parsed.entries.every(item => item.value >= 0 && item.value <= 25));
  // Accepted while any of its days can still be current; old or future files are rejected.
  assert.doesNotThrow(() => parseDmcForecast(fixture, "2026-12-16"));
  assert.throws(() => parseDmcForecast(fixture, "2026-12-17"), /vigencia/);
  assert.throws(() => parseDmcForecast(fixture, "2026-12-12"), /vigencia/);
});

test("rejects altered, executable, duplicated, inconsistent or oversized content as a whole", () => {
  const firstValue = /if \(pronosticosUV\['SCVD'\]!=''\) pronosticosUV\['SCVD'\]\+='\|';\r?\npronosticosUV\['SCVD'\]\+='[\d.]+';\r?\n/;
  assert.match(fixture, firstValue);
  const bad = [
    fixture.replace("/* meteoweb", "/* other"),
    fixture.replace("pronosticosUV['SCVD']+='", "pronosticosUV['SCVD']+=alert(1)+'"),
    fixture.replace(/pronosticosUV\['SCVD'\]\+='[\d.]+'/, "pronosticosUV['SCVD']+='1e3'"),
    fixture.replace(/fechasUV\['SCVD'\]\+='Martes 15'/, "fechasUV['SCVD']+='Lunes 14'"),
    fixture.replace(/fechasUV\['SCVD'\]\+='Martes 15'/, "fechasUV['SCVD']+='Martes 22'"),
    fixture.replace(firstValue, ""),
    fixture + " ".repeat(512 * 1024),
    "/* meteoweb 1.2.3.4 20261213 */\nfechasUV['SCVD']+='Lunes 14';\npronosticosUV['SCVD']+='9.1';\n",
  ];
  for (const text of bad) {
    assert.notEqual(text, fixture);
    assert.throws(() => parseDmcForecast(text, today));
  }
});

test("resolves weekday + day across month, year and leap day; mismatches are rejected", () => {
  assert.equal(resolveDmcForecastDate("Viernes 1", "2026-12-31"), "2027-01-01");
  assert.equal(resolveDmcForecastDate("Domingo 3", "2026-12-31"), "2027-01-03");
  assert.equal(resolveDmcForecastDate("Jueves 1", "2026-12-31"), null);
  assert.equal(resolveDmcForecastDate("Martes 29", "2028-02-28"), "2028-02-29");
  assert.equal(resolveDmcForecastDate("Miércoles 1", "2029-02-28"), null);
  assert.equal(resolveDmcForecastDate("Jueves 1", "2029-02-28"), "2029-03-01");
  assert.equal(resolveDmcForecastDate("Mi&eacute;rcoles 16", "2026-12-13"), "2026-12-16");
  assert.equal(resolveDmcForecastDate("SÁBADO 19", "2026-12-16"), "2026-12-19");
  assert.equal(resolveDmcForecastDate("Domingo 13", "2026-12-13"), null, "the generation day itself is outside the horizon");
});

test("shows only the locality's own current day, including Rapa Nui and permanent UTC-3 Aysén", () => {
  const forecast = forecastOf(entry("SCIP", "2026-12-13", 9.5), entry("SCIP", "2026-12-14", 9.9), entry("SCCY", "2026-12-14", 10.16),
    entry("SCTE", "2026-12-15", 10.63), entry("SCCY", "2026-07-01", 1.2, "2026-06-30"), entry("QUINTA", "2026-06-30", 2.1, "2026-06-29"));
  const lateNight = Date.parse("2026-12-14T04:30:00Z"); // Santiago 01:30 on the 14th, Rapa Nui 23:30 on the 13th.
  assert.equal(dmcForecastToday(forecast, "SCIP", lateNight)?.date, "2026-12-13");
  assert.equal(dmcForecastToday(forecast, "SCCY", lateNight)?.value, 10.16);
  assert.equal(dmcForecastToday(forecast, "SCTE", lateNight), null, "tomorrow's value is never shown today");
  assert.equal(dmcForecastToday(forecast, "XXXX", lateNight), null);
  const winter = Date.parse("2026-07-01T03:30:00Z"); // Santiago UTC-4: 23:30 on Jun 30; Aysén UTC-3: 00:30 on Jul 1.
  assert.equal(dmcLocalDay("America/Coyhaique", winter), "2026-07-01");
  assert.equal(dmcForecastToday(forecast, "SCCY", winter)?.value, 1.2);
  assert.equal(dmcForecastToday(forecast, "QUINTA", winter)?.value, 2.1);
});

test("merge keeps backups for coming days, newest generation wins, past days are dropped", () => {
  const previous = forecastOf(entry("SCVD", "2026-12-12", 9, "2026-12-11"), entry("SCVD", "2026-12-14", 10, "2026-12-12"), entry("SCVD", "2026-12-15", 11, "2026-12-12"));
  const merged = mergeDmcForecast(previous, { generatedOn: "2026-12-13", entries: [entry("SCVD", "2026-12-14", 10.57)] }, new Date("2026-12-14T03:35:00Z"), today);
  assert.deepEqual(merged.entries.map(item => [item.date, item.value]), [["2026-12-14", 10.57], ["2026-12-15", 11]]);
  const older = mergeDmcForecast(merged, { generatedOn: "2026-12-12", entries: [entry("SCVD", "2026-12-14", 3, "2026-12-12")] }, new Date(), today);
  assert.equal(older.entries.find(item => item.date === "2026-12-14")?.value, 10.57);
  assert.equal(older.generatedOn, "2026-12-13");
  assert.equal(readDmcForecastJson({ ...merged, entries: [...merged.entries, { code: "ZZZ", date: "x", value: -1 }] })?.entries.length, 2);
  assert.equal(readDmcForecastJson([]), null);
});

test("DMC rounding and categories; the decimal value is preserved", () => {
  assert.deepEqual(dmcForecastIndex(10.57), { rounded: 11, text: "11+", band: 4 });
  assert.deepEqual(dmcForecastIndex(10.49), { rounded: 10, text: "10", band: 3 });
  assert.deepEqual(dmcForecastIndex(0.2), { rounded: 1, text: "1", band: 0 });
  assert.deepEqual(dmcForecastIndex(2.5), { rounded: 3, text: "3", band: 1 });
  assert.deepEqual(dmcForecastIndex(7.5), { rounded: 8, text: "8", band: 3 });
  assert.equal(parseDmcForecast(fixture, today).entries.some(item => !Number.isInteger(item.value)), true);
});

test("localities: 74 unique codes with plausible coordinates and time zones", () => {
  assert.equal(new Set(dmcForecastLocalities.map(item => item.code)).size, 74);
  for (const item of dmcForecastLocalities) {
    assert.ok(item.latitude < -17 && item.latitude > -63 && item.longitude < -58 && item.longitude > -110, item.code);
  }
  for (const code of ["SCMK", "SCAS", "SCCY", "SCBA", "SCCC", "SCHR"]) assert.equal(dmcForecastLocality(code)?.zone, "America/Coyhaique");
  for (const code of ["SCNT", "SCCI", "SCFM", "SCGZ", "SCEF"]) assert.equal(dmcForecastLocality(code)?.zone, "America/Punta_Arenas");
  assert.equal(dmcForecastLocality("SCIP")?.zone, "Pacific/Easter");
  assert.equal(dmcForecastLocality("SCTE")?.kind, "aerodrome");
  assert.equal(dmcForecastLocality("CECS")?.kind, "locality");
});

test("campaign reference locality is optional and must be a known locality", () => {
  const content = (extra: Record<string, unknown>) => ({ schemaVersion: 1, design: { name: "UV", color: "#0f4c81", font: "system", style: "clean" }, variants: [],
    blocks: [{ id: "dmc", hidden: false, type: "uv-dmc", mode: "suggested", timezone: "America/Santiago", ...extra }] });
  assert.doesNotThrow(() => validateCampaignContent(content({})));
  assert.doesNotThrow(() => validateCampaignContent(content({ forecastCode: "SCTE" })));
  assert.throws(() => validateCampaignContent(content({ forecastCode: "XXXX" })));
  assert.throws(() => validateCampaignContent(content({ forecastCode: 3 })));
});

test("campaign locality applies by default; only an explicit worker action replaces it", () => {
  assert.deepEqual(dmcForecastChoice({ reference: "SCVD" }), { code: "SCVD", source: "campaign" });
  assert.deepEqual(dmcForecastChoice({ reference: "SCVD", located: "SCTE" }), { code: "SCTE", source: "location" });
  assert.deepEqual(dmcForecastChoice({ reference: "SCVD", located: "SCTE", manual: "SCJO" }), { code: "SCJO", source: "manual" });
  assert.equal(dmcForecastChoice({}), null);
});

test("three-day backup: after one download the source can stop for two days; never beyond the horizon", () => {
  const parsed = parseDmcForecast(fixture, today);
  const stored = mergeDmcForecast(null, parsed, new Date("2026-12-14T03:35:00Z"), today);
  // No further downloads: each day still shows its own value, read only from storage.
  for (const [instant, date] of [["2026-12-14T15:00:00Z", "2026-12-14"], ["2026-12-15T15:00:00Z", "2026-12-15"], ["2026-12-16T15:00:00Z", "2026-12-16"]]) {
    const shown = dmcForecastToday(stored, "SCVD", Date.parse(instant));
    assert.equal(shown?.date, date);
    assert.equal(shown?.value, parsed.entries.find(item => item.code === "SCVD" && item.date === date)?.value, "original decimal kept");
  }
  assert.equal(dmcForecastToday(stored, "SCVD", Date.parse("2026-12-17T15:00:00Z")), null);
});
