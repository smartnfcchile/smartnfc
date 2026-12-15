export type DmcStation = {
  code: string; name: string; latitude: number; longitude: number; altitude: number | null;
  reading: { value: number; at: string } | null;
};

export const dmcPortal = "https://climatologia.meteochile.gob.cl/application/index/menuTematicoRadiacion";
export const dmcForecastPortal = "https://www.meteochile.gob.cl/PortalDMC-web/otros_pronosticos/radiacion_uv.xhtml";
export const dmcCoverageKm = 35;

export function dmcDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function decimal(value: unknown) {
  if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
  return typeof value === "string" && /^-?\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.replace(",", ".")) : NaN;
}

function stationName(value: string) {
  if (!/[ÃÂ]/.test(value)) return value.trim();
  try {
    if ([...value].some(char => char.charCodeAt(0) > 255)) return value.trim();
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(value, char => char.charCodeAt(0))).trim();
  } catch { return value.trim(); }
}

export function parseDmcUv(value: unknown, now = Date.now()): DmcStation[] {
  const rows = record(value).datosRecientes;
  if (!Array.isArray(rows) || !rows.length || rows.length > 150) throw new Error("Respuesta DMC inválida");
  const stations = new Map<string, DmcStation>();
  for (const raw of rows) {
    const row = record(raw);
    const info = record(row.estacion);
    const code = typeof info.codigoNacional === "string" || typeof info.codigoNacional === "number" ? String(info.codigoNacional).trim() : "";
    const name = typeof info.nombreEstacion === "string" ? stationName(info.nombreEstacion).slice(0, 180) : "";
    const latitude = decimal(info.latitud), longitude = decimal(info.longitud), altitude = decimal(info.altura);
    if (!/^\d{1,12}$/.test(code) || !name || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) continue;
    let reading = stations.get(code)?.reading ?? null;
    if (Array.isArray(row.indiceUV)) for (const rawSample of row.indiceUV) {
      const sample = record(rawSample);
      const date = typeof sample.fecha === "string" ? /^(\d{2})-(\d{2})-(\d{4})$/.exec(sample.fecha) : null;
      if (!date || typeof sample.hora !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(sample.hora)) continue;
      const isoDate = `${date[3]}-${date[2]}-${date[1]}`;
      const at = `${isoDate}T${sample.hora}Z`;
      const index = decimal(sample.indiceUV), time = Date.parse(at);
      if (dmcDate(isoDate) && index >= 0 && Number.isFinite(index) && time <= now && (!reading || time > Date.parse(reading.at))) {
        reading = { value: index, at };
      }
    }
    stations.set(code, { code, name, latitude, longitude, altitude: Number.isFinite(altitude) ? altitude : null, reading });
  }
  if (!stations.size) throw new Error("Respuesta DMC sin estaciones válidas");
  return [...stations.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
}

export function dmcQuality(reading: DmcStation["reading"], now = Date.now()) {
  if (!reading) return "missing";
  return now - Date.parse(reading.at) <= 30 * 60_000 ? "recent" : "stale";
}

export const dmcBands = [
  { label: "Bajo", color: "#299B32" }, { label: "Moderado", color: "#E7CF00" },
  { label: "Alto", color: "#F58000" }, { label: "Muy alto", color: "#DB1837" },
  { label: "Extremo", color: "#793CB5" },
];

export function dmcBand(value: number) {
  const index = Math.round(value);
  return index <= 2 ? 0 : index <= 5 ? 1 : index <= 7 ? 2 : index <= 10 ? 3 : 4;
}

/** Any point with coordinates: an observed station or a forecast locality. */
export type DmcPlace = { code: string; name: string; latitude: number; longitude: number; altitude?: number | null };

/** Nearest place regardless of the representativeness radius (altitude filter kept when given). */
export function nearestDmcStation<T extends DmcPlace>(stations: T[], latitude: number, longitude: number, altitude: number | null) {
  const radians = Math.PI / 180;
  let best: { station: T; km: number } | null = null;
  for (const station of stations) {
    if (altitude !== null && station.altitude != null && Math.abs(altitude - station.altitude) > 300) continue;
    const a = Math.sin((station.latitude - latitude) * radians / 2) ** 2 +
      Math.cos(latitude * radians) * Math.cos(station.latitude * radians) * Math.sin((station.longitude - longitude) * radians / 2) ** 2;
    const km = 12742 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
    if (!best || km < best.km) best = { station, km };
  }
  return best;
}

/** Representative station: the nearest one, only within dmcCoverageKm. */
export function selectDmcStation<T extends DmcPlace>(stations: T[], latitude: number, longitude: number, altitude: number | null) {
  const nearest = nearestDmcStation(stations, latitude, longitude, altitude);
  return nearest && nearest.km <= dmcCoverageKm ? nearest : null;
}

/** Display-only label: expands DMC abbreviations without altering cached data. */
export function dmcStationLabel(name: string) {
  return name.replace(/\s+/g, " ").trim()
    .replace(/\bAp\.(?=$|\s|,|\))/g, "Aeropuerto")
    .replace(/\bAd\.(?=$|\s|,|\))/g, "Aeródromo");
}

export function dmcStationOptions(stations: DmcStation[]) {
  return stations.map(station => ({ code: station.code, label: dmcStationLabel(station.name) }))
    .sort((a, b) => a.label.localeCompare(b.label, "es"));
}

/** Minimum spacing between national DMC queries. Default 15 min; never below 15 min; at most daily. */
export function dmcIntervalMs(value = process.env.SMARTNFC_DMC_UV_INTERVAL_MINUTES) {
  const minutes = value && /^\d{1,4}$/.test(value.trim()) ? Number(value) : 15;
  return Math.min(Math.max(minutes, 15), 1440) * 60_000;
}

/** Within dmcCoverageKm (an internal technical criterion, not a regulatory requirement) is a match;
 * beyond it only the nearest place is reported, never presented as local. */
export function classifyDmcPlace(places: DmcPlace[], latitude: number, longitude: number): Exclude<DmcLocation, { kind: "failure" }> | null {
  const nearest = nearestDmcStation(places, latitude, longitude, null);
  if (!nearest) return null;
  return nearest.km <= dmcCoverageKm ? { kind: "match", code: nearest.station.code, km: nearest.km }
    : { kind: "outside", code: nearest.station.code, name: nearest.station.name, km: nearest.km };
}

type Located = { status: "located"; latitude: number; longitude: number };
type LocateResult = Located | { status: "blocked" | "denied" | "timeout" | "inaccurate" | "unsupported" | "unavailable" };
export type DmcLocation =
  | { kind: "match"; code: string; km: number }
  | { kind: "outside"; code: string; name: string; km: number }
  | { kind: "failure"; status: Exclude<LocateResult["status"], "located"> };

export const dmcGeoMessages: Record<Extract<DmcLocation, { kind: "failure" }>["status"], string> = {
  blocked: "La política de esta página bloquea la ubicación.",
  denied: "No se concedió permiso para usar la ubicación.",
  timeout: "El teléfono tardó demasiado en entregar su ubicación.",
  inaccurate: "La ubicación recibida no tiene suficiente precisión.",
  unsupported: "Este navegador o conexión no admite la ubicación.",
  unavailable: "El teléfono no pudo determinar su ubicación.",
};

/** At most two location requests per user action: a second fresh one only when the first is outside coverage.
 * Coordinates stay in memory for this call; only the station code and distance are returned. */
export async function locateDmcStation(stations: DmcPlace[], locate: () => Promise<LocateResult>, onRetry?: () => void): Promise<DmcLocation> {
  const first = await locate();
  if (first.status !== "located") return { kind: "failure", status: first.status };
  const evaluate = ({ latitude, longitude }: Located) => classifyDmcPlace(stations, latitude, longitude);
  const initial = evaluate(first);
  if (!initial || initial.kind === "match") return initial ?? { kind: "failure", status: "unavailable" };
  onRetry?.();
  const second = await locate();
  return second.status === "located" ? evaluate(second) ?? initial : initial;
}
