import { get } from "node:https";
import { prisma } from "../prisma";
import { dmcIntervalMs, parseDmcUv, type DmcStation } from "./dmc-uv";
import { dmcForecastMaxBytes, dmcForecastSource, dmcLocalDay, mergeDmcForecast, parseDmcForecast, readDmcForecastJson, type DmcForecast } from "./dmc-uv-forecast";

const endpoint = "https://climatologia.meteochile.gob.cl/application/servicios/getRecienteUvb";

export async function readDmcUv(): Promise<DmcStation[]> {
  if (process.env.SMARTNFC_DMC_UV !== "1") return [];
  try {
    const row = await prisma.dmcUvSnapshot.findUnique({ where: { id: 1 } });
    return Array.isArray(row?.stations) ? row.stations as unknown as DmcStation[] : [];
  } catch { return []; }
}

// Callers: the manual CLI and the disabled-by-default cron route. Public pages only read the last snapshot.
// The advisory lock plus attemptedAt strictly enforce the configured interval across manual and automatic callers.
// A warm function can reuse a pooled PostgreSQL connection that the server already closed.
export function isClosedConnectionError(error: unknown) {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === "P1017" || typeof message === "string" &&
    /Server has closed the connection|kind: Closed|Connection terminated unexpectedly/i.test(message);
}

/** Retries once, and only on a closed connection. Used solely for the reservation step, before any DMC request:
 * if a first attempt did commit its reservation, the retry sees attemptedAt and returns throttled, so the DMC
 * is never queried twice in one interval. */
export async function retryOnClosedConnection<T>(step: () => Promise<T>): Promise<T> {
  try { return await step(); } catch (error) {
    if (!isClosedConnectionError(error)) throw error;
    console.warn("DMC_UV_DB_RETRY");
    return step();
  }
}

export async function ingestDmcUv(load: () => Promise<unknown> = fetchDmcUv) {
  const reserved = await retryOnClosedConnection(() => prisma.$transaction(async tx => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(745102, 30) AS locked`;
    if (!lock?.locked) return null;
    const previous = await tx.dmcUvSnapshot.findUnique({ where: { id: 1 } });
    const now = new Date();
    if (previous && +now - +previous.attemptedAt < dmcIntervalMs()) return null;
    await tx.dmcUvSnapshot.upsert({ where: { id: 1 }, create: { id: 1, stations: [], attemptedAt: now }, update: { attemptedAt: now } });
    return { at: now, previous: Array.isArray(previous?.stations) ? previous.stations as unknown as DmcStation[] : [] };
   }));
  if (!reserved) return { status: "throttled" as const };
  const stations = parseDmcUv(await load());
  const previous = new Map(reserved.previous.map(station => [station.code, station]));
  for (const station of stations) {
    const old = previous.get(station.code)?.reading;
    if (old && (!station.reading || Date.parse(old.at) > Date.parse(station.reading.at))) station.reading = old;
    previous.set(station.code, station);
  }
  const result = await prisma.dmcUvSnapshot.updateMany({
    where: { id: 1, attemptedAt: reserved.at }, data: { stations: [...previous.values()] },
  });
  return result.count === 1 ? { status: "updated" as const, stations: previous.size } : { status: "superseded" as const };
}

function fetchDmcUv(): Promise<unknown> {
  const user = process.env.SMARTNFC_DMC_USER, token = process.env.SMARTNFC_DMC_TOKEN;
  if (!user || !token) throw new Error("Credenciales DMC ausentes");
  const url = new URL(endpoint);
  url.searchParams.set("usuario", user);
  url.searchParams.set("token", token);
  // Use native HTTPS, not cacheable/instrumented Next fetch. No redirects or upstream error details.
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("No se pudo obtener el servicio DMC"));
    const request = get(url, { signal: AbortSignal.timeout(20_000), headers: { Accept: "application/json" } }, response => {
      if (response.statusCode !== 200) { response.destroy(); fail(); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > 8 * 1024 * 1024) { response.destroy(); fail(); }
        else chunks.push(chunk);
      });
      response.on("error", fail);
      response.on("end", () => {
        try { resolve(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)))); }
        catch { fail(); }
      });
    });
    request.on("error", fail);
  });
}

// ─── Official daily forecast (table DmcUvForecast, single row id 1) ────────────────────────────────
// Fully independent of the observed readings (DmcUvSnapshot): own switch, own table, own advisory lock key
// and own failure handling. Reading and downloading are both off unless SMARTNFC_DMC_UV_FORECAST=1.
const forecastRow = 1;
export const dmcForecastEnabled = () => process.env.SMARTNFC_DMC_UV_FORECAST === "1";

export async function readDmcUvForecast(): Promise<DmcForecast | null> {
  if (!dmcForecastEnabled()) return null;
  try {
    const row = await prisma.dmcUvForecast.findUnique({ where: { id: forecastRow } });
    return readDmcForecastJson(row?.forecast);
  } catch { return null; }
}

function santiagoMinutes(now: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (type: string) => Number(parts.find(part => part.type === type)?.value);
  return get("hour") * 60 + get("minute");
}

/** One successful national download per Chilean day, from 00:30 (the DMC regenerates the file around 23:40);
 * after a failure, at most one new attempt per hour. */
export function dmcForecastDue(previous: { attemptedAt: Date; forecast: DmcForecast | null } | null, now: Date) {
  if (santiagoMinutes(now) < 30) return false;
  const today = dmcLocalDay("America/Santiago", now);
  const fetched = previous?.forecast ? new Date(previous.forecast.fetchedAt) : null;
  if (fetched && Number.isFinite(+fetched) && dmcLocalDay("America/Santiago", fetched) === today && santiagoMinutes(fetched) >= 30) return false;
  return !previous || +now - +previous.attemptedAt >= 60 * 60_000;
}

export async function ingestDmcUvForecast(load: () => Promise<string> = fetchDmcForecast) {
  const reserved = await retryOnClosedConnection(() => prisma.$transaction(async tx => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(745102, 31) AS locked`;
    if (!lock?.locked) return null;
    const row = await tx.dmcUvForecast.findUnique({ where: { id: forecastRow } });
    const previous = row ? { attemptedAt: row.attemptedAt, forecast: readDmcForecastJson(row.forecast) } : null;
    const now = new Date();
    if (!dmcForecastDue(previous, now)) return null;
    await tx.dmcUvForecast.upsert({ where: { id: forecastRow }, create: { id: forecastRow, forecast: {}, attemptedAt: now }, update: { attemptedAt: now } });
    return { at: now, previous: previous?.forecast ?? null };
  }));
  if (!reserved) return { status: "throttled" as const };
  const today = dmcLocalDay("America/Santiago", reserved.at);
  const parsed = parseDmcForecast(await load(), today);
  if (parsed.unknown.length) console.warn("DMC_UV_FORECAST_UNKNOWN_LOCALITIES", parsed.unknown.join(","));
  const forecast = mergeDmcForecast(reserved.previous, parsed, reserved.at, today);
  const result = await prisma.dmcUvForecast.updateMany({ where: { id: forecastRow, attemptedAt: reserved.at }, data: { forecast } });
  return result.count === 1 ? { status: "updated" as const, entries: forecast.entries.length } : { status: "superseded" as const };
}

/** Public file, no credentials. Fixed HTTPS URL, no redirects, 10 s and 512 KB limits. Returned as text only. */
function fetchDmcForecast(): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = () => reject(new Error("No se pudo obtener el pronóstico DMC"));
    const request = get(dmcForecastSource, { signal: AbortSignal.timeout(10_000), headers: { Accept: "text/javascript, text/plain" } }, response => {
      if (response.statusCode !== 200) { response.destroy(); fail(); return; }
      const chunks: Buffer[] = [];
      let bytes = 0;
      response.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > dmcForecastMaxBytes) { response.destroy(); fail(); }
        else chunks.push(chunk);
      });
      response.on("error", fail);
      response.on("end", () => {
        const body = Buffer.concat(chunks);
        try { resolve(new TextDecoder("utf-8", { fatal: true }).decode(body)); }
        catch { resolve(new TextDecoder("latin1").decode(body)); }
      });
    });
    request.on("error", fail);
  });
}
