import { get } from "node:https";
import { prisma } from "../prisma";
import { dmcIntervalMs, parseDmcUv, type DmcStation } from "./dmc-uv";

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
export async function ingestDmcUv(load: () => Promise<unknown> = fetchDmcUv) {
  const reserved = await prisma.$transaction(async tx => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(745102, 30) AS locked`;
    if (!lock?.locked) return null;
    const previous = await tx.dmcUvSnapshot.findUnique({ where: { id: 1 } });
    const now = new Date();
    if (previous && +now - +previous.attemptedAt < dmcIntervalMs()) return null;
    await tx.dmcUvSnapshot.upsert({ where: { id: 1 }, create: { id: 1, stations: [], attemptedAt: now }, update: { attemptedAt: now } });
    return { at: now, previous: Array.isArray(previous?.stations) ? previous.stations as unknown as DmcStation[] : [] };
  });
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
