import { dmcBand, dmcDate } from "./dmc-uv";
import { dmcForecastLocality, type DmcForecastZone } from "./dmc-uv-forecast-localities";

// Official DMC clear-sky UV forecast: daily maximum per locality for the three days after the file's
// generation date. The file is JavaScript; it is read strictly as text and never executed.
export const dmcForecastSource = "https://archivos.meteochile.gob.cl/portaldmc/meteochile/clima1/pronradUV.js";
export const dmcForecastPage = "https://www.meteochile.gob.cl/PortalDMC-web/otros_pronosticos/climatologia_pronostico_uv.xhtml";
export const dmcForecastMaxBytes = 512 * 1024;
const horizonDays = 3;

export type DmcForecastEntry = { code: string; date: string; value: number; generatedOn: string };
export type DmcForecast = { generatedOn: string; fetchedAt: string; entries: DmcForecastEntry[] };

/** Local calendar day (YYYY-MM-DD). Phones with tz data older than 2025b lack America/Coyhaique: Aysén,
 * Magallanes and El Chaltén all keep a fixed UTC-3, so that offset is the fallback. */
export function dmcLocalDay(zone: DmcForecastZone | "UTC", now: number | Date = Date.now()) {
  const format = (timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try { return format(zone); } catch { return format(zone === "Pacific/Easter" ? "America/Santiago" : "Etc/GMT+3"); }
}

export function dmcAddDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const weekdays = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const entities: Record<string, string> = { "&aacute;": "a", "&eacute;": "e", "&iacute;": "i", "&oacute;": "o", "&uacute;": "u" };
function label(value: string) {
  return value.replace(/&[a-z]+;/gi, entity => entities[entity.toLowerCase()] ?? entity)
    .normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** "Domingo 13" → the only date in the real horizon (generation day + 1…3) with that day of month AND weekday.
 * Month and year changes follow from the generation date; anything else is rejected. */
export function resolveDmcForecastDate(text: string, generatedOn: string) {
  const match = /^([a-z]+) (\d{1,2})$/.exec(label(text));
  const weekday = match ? weekdays.indexOf(match[1]) : -1;
  if (!match || weekday < 0) return null;
  const candidates = Array.from({ length: horizonDays }, (_, i) => dmcAddDays(generatedOn, i + 1)).filter(day => {
    const date = new Date(`${day}T00:00:00Z`);
    return date.getUTCDate() === Number(match[2]) && date.getUTCDay() === weekday;
  });
  return candidates.length === 1 ? candidates[0] : null;
}

/** Parses the file as data. Any malformed, inconsistent, duplicated or out-of-horizon content rejects the
 * whole file, so previously stored forecasts are kept. Only curated localities are retained. */
export function parseDmcForecast(text: string, today: string) {
  if (typeof text !== "string" || !text || text.length > dmcForecastMaxBytes) throw new Error("Pronóstico DMC inválido");
  const head = /^﻿?\s*\/\*\s*meteoweb\s+[\d.]+\s+(\d{4})(\d{2})(\d{2})\s*\*\//.exec(text);
  const generatedOn = head ? `${head[1]}-${head[2]}-${head[3]}` : "";
  // Old files only hold past days; a generation date after today means a wrong file or clock.
  if (!dmcDate(generatedOn) || generatedOn > today || generatedOn < dmcAddDays(today, -horizonDays)) throw new Error("Pronóstico DMC fuera de vigencia");
  const loose = text.match(/(?:fechasUV|pronosticosUV)\s*\[[^\]]*\]\s*\+=/g)?.length ?? 0;
  const strict = [...text.matchAll(/(fechasUV|pronosticosUV)\['([A-Z]{3,6})'\]\+='([^'\\\n]{1,40})';/g)];
  if (!strict.length || strict.length !== loose) throw new Error("Pronóstico DMC con formato inesperado");
  const series = new Map<string, { dates: string[]; values: string[] }>();
  for (const [, kind, code, value] of strict) {
    if (value === "|") continue;
    const item = series.get(code) ?? { dates: [], values: [] };
    (kind === "fechasUV" ? item.dates : item.values).push(value);
    series.set(code, item);
  }
  if (series.size < 50) throw new Error("Pronóstico DMC incompleto");
  const entries: DmcForecastEntry[] = [], unknown: string[] = [];
  for (const [code, { dates, values }] of series) {
    if (!dates.length || dates.length !== values.length || dates.length > horizonDays) throw new Error("Pronóstico DMC inconsistente");
    let last = "";
    const rows = dates.map((text, i) => {
      const date = resolveDmcForecastDate(text, generatedOn);
      const value = /^\d{1,2}(?:\.\d{1,3})?$/.test(values[i]) ? Number(values[i]) : NaN;
      if (!date || date <= last || !(value >= 0 && value <= 25)) throw new Error("Pronóstico DMC inconsistente");
      last = date;
      return { code, date, value, generatedOn };
    });
    if (dmcForecastLocality(code)) entries.push(...rows); else unknown.push(code);
  }
  return { generatedOn, entries, unknown };
}

function validEntry(value: unknown): value is DmcForecastEntry {
  const item = (value ?? {}) as Record<string, unknown>;
  return typeof item.code === "string" && !!dmcForecastLocality(item.code) && dmcDate(item.date) && dmcDate(item.generatedOn) &&
    typeof item.value === "number" && item.value >= 0 && item.value <= 25;
}

/** Stored JSON (row id 2) → forecast, discarding anything not matching the expected shape. */
export function readDmcForecastJson(value: unknown): DmcForecast | null {
  const data = (value ?? {}) as Record<string, unknown>;
  if (!Array.isArray(data.entries) || !dmcDate(data.generatedOn) || typeof data.fetchedAt !== "string") return null;
  return { generatedOn: data.generatedOn, fetchedAt: data.fetchedAt, entries: data.entries.filter(validEntry) };
}

/** Per locality and date the most recently generated value wins; days before yesterday (Chile) are dropped.
 * Earlier downloads keep covering the coming days if the source stops updating. */
export function mergeDmcForecast(previous: DmcForecast | null, next: { generatedOn: string; entries: DmcForecastEntry[] }, fetchedAt: Date, today: string): DmcForecast {
  const keep = new Map<string, DmcForecastEntry>();
  for (const entry of [...previous?.entries ?? [], ...next.entries]) {
    const key = `${entry.code}|${entry.date}`, old = keep.get(key);
    if (entry.date >= dmcAddDays(today, -1) && (!old || entry.generatedOn >= old.generatedOn)) keep.set(key, entry);
  }
  const generatedOn = previous && previous.generatedOn > next.generatedOn ? previous.generatedOn : next.generatedOn;
  return { generatedOn, fetchedAt: fetchedAt.toISOString(), entries: [...keep.values()].sort((a, b) => a.code.localeCompare(b.code) || a.date.localeCompare(b.date)) };
}

/** The campaign's permanent locality applies by default. Only an explicit worker action replaces it: choosing
 * a locality in the list, or tapping "Usar mi ubicación" (never located automatically on page load). */
export function dmcForecastChoice(choice: { manual?: string; located?: string; reference?: string }) {
  return choice.manual ? { code: choice.manual, source: "manual" as const }
    : choice.located ? { code: choice.located, source: "location" as const }
    : choice.reference ? { code: choice.reference, source: "campaign" as const }
    : null;
}

/** Only the value for the locality's own current day; never yesterday's or tomorrow's. */
export function dmcForecastToday(forecast: DmcForecast | null | undefined, code: string | undefined, now: number | Date = Date.now()) {
  const locality = dmcForecastLocality(code);
  if (!forecast || !locality) return null;
  const today = dmcLocalDay(locality.zone, now);
  const entry = forecast.entries.find(item => item.code === locality.code && item.date === today);
  return entry ? { ...entry, locality } : null;
}

/** DMC display criterion (radiacionUv map): round to the nearest integer, at least 1, 11 or more shown as "11+".
 * Bands match the WHO/DMC scale. The original decimal value is kept for display and storage. */
export function dmcForecastIndex(value: number) {
  const rounded = Math.max(1, Math.round(value));
  return { rounded, text: rounded >= 11 ? "11+" : String(rounded), band: dmcBand(rounded) };
}

/** Preventive tiers used by the DMC map: no special protection (≤2), protection (3–7), extra protection (≥8). */
export function dmcForecastAdvice(rounded: number) {
  return rounded <= 2 ? "Riesgo bajo: mantén las medidas básicas definidas por tu empresa, como gafas con filtro UV si trabajas al aire libre."
    : rounded <= 7 ? "Protección necesaria: usa protector solar, gafas con filtro UV, ropa de manga larga y protección para cabeza y cuello. Busca sombra en las pausas."
    : "Protección extra: reduce la exposición entre las 11 y las 16 horas cuando sea posible, busca sombra y usa todos los elementos de protección.";
}
