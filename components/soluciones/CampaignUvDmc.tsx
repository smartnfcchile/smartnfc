"use client";

import { useEffect, useRef, useState } from "react";
import type { CampaignBlock } from "../../lib/soluciones/campaign-content";
import { classifyDmcPlace, dmcBand, dmcBands, dmcCoverageKm, dmcForecastPortal, dmcGeoMessages, dmcPortal, dmcQuality, dmcStationLabel, dmcStationOptions, locateDmcStation, type DmcPlace, type DmcStation } from "../../lib/soluciones/dmc-uv";
import { dmcForecastAdvice, dmcForecastChoice, dmcForecastIndex, dmcForecastPage, dmcForecastToday, type DmcForecast } from "../../lib/soluciones/dmc-uv-forecast";
import { dmcForecastLocalities, dmcForecastLocality } from "../../lib/soluciones/dmc-uv-forecast-localities";
import { locateOnce } from "../../lib/soluciones/smartnfc-geo";
import styles from "./CampaignUvPremium.module.css";

type Block = Extract<CampaignBlock, { type: "uv-dmc" }>;
const format = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });
const decimals = new Intl.NumberFormat("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const forecastOptions = [...dmcForecastLocalities].sort((a, b) => a.name.localeCompare(b.name, "es"));
const point = (angle: number) => [120 - 96 * Math.cos(angle), 110 - 96 * Math.sin(angle)].map(n => n.toFixed(3));

function Gauge({ band, value, caption }: { band: number; value: string; caption: string }) {
  return <div className={styles.gauge}>
    <svg viewBox="0 0 240 116" aria-hidden="true">
      {dmcBands.map(({ color }, i) => <path key={color} d={`M ${point(Math.PI * (i * .2 + .025)).join(" ")} A 96 96 0 0 1 ${point(Math.PI * ((i + 1) * .2 - .025)).join(" ")}`} stroke={color} fill="none" strokeWidth="12" strokeLinecap="round" />)}
      {band >= 0 && <circle cx={point(Math.PI * (.1 + .2 * band))[0]} cy={point(Math.PI * (.1 + .2 * band))[1]} r="7" fill="white" stroke="#102743" strokeWidth="2" />}
    </svg>
    <div><strong>{value}</strong><small>{caption}</small></div>
  </div>;
}

const bandStyle = (band: number) => ({ color: band === 3 || band === 4 ? "white" : "#111827", backgroundColor: dmcBands[band]?.color ?? "#e2e8f0" });

export default function CampaignUvDmc({ block, stations, forecast = null }: { block: Block; stations: DmcStation[]; forecast?: DmcForecast | null }) {
  const [selected, setSelected] = useState("");
  const [suggestion, setSuggestion] = useState<{ code: string; km: number } | null>(null);
  const [outside, setOutside] = useState<{ code: string; name: string; km: number } | null>(null);
  const [forecastManual, setForecastManual] = useState("");
  const [forecastGeo, setForecastGeo] = useState<{ code: string; km: number } | null>(null);
  const [forecastOutside, setForecastOutside] = useState<{ code: string; name: string; km: number } | null>(null);
  const [message, setMessage] = useState("");
  const [locating, setLocating] = useState(false);
  const busy = useRef(false);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const refresh = () => setNow(Date.now());
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, []);
  // In suggested mode a manual choice overrides the location suggestion until the worker locates again.
  const manualChoice = block.mode === "manual" || block.mode === "suggested" && !!selected;
  const station = stations.find(item => item.code === (
    block.mode === "fixed" ? block.stationCode : manualChoice ? selected : suggestion?.code
  ));
  const options = dmcStationOptions(stations);
  const reading = station?.reading;
  const status = now === null ? "missing" : dmcQuality(reading ?? null, now);
  const band = status === "recent" && reading ? dmcBand(reading.value) : -1;
  const label = dmcBands[band]?.label;
  const localeDay = now === null ? null : new Intl.DateTimeFormat("en-CA", { timeZone: block.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const forecastCode = dmcForecastChoice({ manual: forecastManual, located: forecastGeo?.code, reference: block.forecastCode })?.code;
  const forecastPlace = dmcForecastLocality(forecastCode);
  const today = now === null ? null : dmcForecastToday(forecast, forecastCode, now);
  const index = today ? dmcForecastIndex(today.value) : null;
  const regional = !!forecastManual && forecastOutside?.code === forecastManual ? forecastOutside : null;
  async function locate() {
    // Synchronous guard: repeated taps while locating never start a parallel request.
    if (busy.current) return;
    busy.current = true;
    setLocating(true);
    try { await runLocate(); } finally { busy.current = false; setLocating(false); }
  }
  async function runLocate() {
    setSelected("");
    setSuggestion(null);
    setOutside(null);
    setForecastManual("");
    setForecastGeo(null);
    setForecastOutside(null);
    setMessage(forecast ? "Buscando tu localidad…" : "Buscando una estación de referencia…");
    // Coordinates stay in memory for this call only; never stored or sent.
    const seen: { at?: { latitude: number; longitude: number } } = {};
    const track = async () => {
      const result = await locateOnce({ maxAccuracyMeters: 500, timeoutMs: 10000 });
      if (result.status === "located") seen.at = { latitude: result.latitude, longitude: result.longitude };
      return result;
    };
    const primary: DmcPlace[] = forecast ? dmcForecastLocalities : stations;
    const result = await locateDmcStation(primary, track, () => setMessage("Confirmando tu ubicación…"));
    if (result.kind === "failure") { setMessage(dmcGeoMessages[result.status]); return; }
    setMessage("");
    const observed = !forecast ? result : seen.at && stations.length ? classifyDmcPlace(stations, seen.at.latitude, seen.at.longitude) : null;
    if (forecast) {
      if (result.kind === "match") setForecastGeo({ code: result.code, km: result.km });
      else setForecastOutside({ code: result.code, name: result.name, km: result.km });
    }
    if (block.mode === "suggested" && observed) {
      if (observed.kind === "match") setSuggestion({ code: observed.code, km: observed.km });
      else setOutside({ code: observed.code, name: observed.name, km: observed.km });
    }
  }
  return <section className={styles.card} aria-label={forecast ? "Índice UV DMC" : "Índice UV observado"}>
    {forecast && <div aria-label="Pronóstico UV máximo DMC">
      <div className={styles.top}><div><h2>Índice UV máximo pronosticado hoy</h2><small>{forecastPlace ? forecastPlace.name : "Pronóstico oficial DMC"}</small></div>
        <span>{today ? "PRONÓSTICO" : forecastPlace ? "SIN PRONÓSTICO" : "SELECCIONA TU LOCALIDAD"}</span></div>
      {today && index ? <>
        <Gauge band={index.band} value={index.text} caption="Máximo del día" />
        <p role="status" className="text-center font-semibold" style={bandStyle(index.band)}>Riesgo {dmcBands[index.band].label.toLowerCase()}</p>
        <p>{today.locality.name} · {new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${today.date}T12:00:00Z`))} · Pronóstico para cielo despejado</p>
        <p className={styles.legal}>Valor DMC: {decimals.format(today.value)}. Se informa redondeado al entero, como en el mapa oficial de la DMC.</p>
      </> : <p role="status" className="text-center font-semibold" style={bandStyle(-1)}>
        {forecastPlace ? `Pronóstico DMC no disponible para hoy en ${forecastPlace.name}` : "Selecciona tu localidad para ver el pronóstico de hoy"}
      </p>}
      {regional && <p className={styles.legal}>Referencia regional: {dmcForecastLocality(regional.code)?.name}, a {format.format(Math.round(regional.km))} km de tu ubicación. No corresponde a tu ubicación exacta.</p>}
      {forecastGeo && !forecastManual && <p>Localidad según tu ubicación, a {format.format(forecastGeo.km)} km.</p>}
      {forecastOutside && !forecastManual && <>
        <p role="status">La localidad con pronóstico más cercana es {dmcForecastLocality(forecastOutside.code)?.name}, a {format.format(Math.round(forecastOutside.km))} km, fuera del radio de referencia de {dmcCoverageKm} km.</p>
        <button type="button" onClick={() => setForecastManual(forecastOutside.code)}>Usar {dmcForecastLocality(forecastOutside.code)?.name} como referencia regional</button>
      </>}
      <label>Localidad del pronóstico<select aria-label="Localidad del pronóstico" className="block w-full rounded border p-2" value={forecastManual} onChange={e => { setForecastManual(e.target.value); if (e.target.value) setMessage(""); }}>
        <option value="">{block.forecastCode && !forecastGeo ? `Referencia de la campaña: ${dmcForecastLocality(block.forecastCode)?.name}` : "Seleccionar localidad"}</option>
        {forecastOptions.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
      </select></label>
      <p className={styles.tip}>{index ? dmcForecastAdvice(index.rounded) : "Sin pronóstico vigente: aplica igualmente las medidas preventivas y los elementos de protección definidos por tu empresa."}</p>
      <p className={styles.legal}>Fuente: <a href={dmcForecastPage}>Dirección Meteorológica de Chile</a>, pronóstico del índice UV máximo diario para día despejado. La nubosidad puede modificar el índice real.</p>
    </div>}
    <div className={styles.top}><div><h2>Índice UV observado</h2><small>{station ? dmcStationLabel(station.name) : forecast ? "Medición complementaria · red DMC" : "Red nacional DMC"}</small></div>
      <span>{!station && block.mode !== "fixed" ? "SELECCIONA TU ESTACIÓN" : status === "recent" ? "RECIENTE" : status === "stale" ? "NO ACTUALIZADO" : "SIN DATOS"}</span></div>
    <Gauge band={band} value={status === "recent" && reading ? format.format(reading.value) : "—"} caption="Medición de estación" />
    <p role="status" className="text-center font-semibold" style={bandStyle(band)}>
      {label ? `Riesgo ${label.toLowerCase()}` : station ? status === "stale" ? "No actualizado" : "Sin datos"
        : block.mode === "fixed" ? "Sin datos" : outside ? "Fuera de cobertura" : "Selecciona tu estación"}
    </p>
    {reading && <p>{status === "stale" ? "Última medición registrada" : "Hora de medición"}: {new Intl.DateTimeFormat("es-CL", {
      timeZone: block.timezone, dateStyle: "short", timeStyle: "short",
    }).format(new Date(reading.at))} ({block.timezone})</p>}
    {(block.mode === "suggested" || forecast) &&
      <button type="button" disabled={(!forecast && !stations.length) || locating} aria-busy={locating} onClick={locate}>{locating ? "Buscando ubicación…" : "Usar mi ubicación"}</button>}
    {message && <p role="status">{message}</p>}
    {block.mode === "suggested" && <>
      {suggestion && !selected && <p>Distancia de referencia: {format.format(suggestion.km)} km</p>}
      {outside && !selected && <>
        <p role="status">La estación más cercana es {dmcStationLabel(outside.name)}, a {format.format(Math.round(outside.km))} km, fuera del radio de referencia de {dmcCoverageKm} km.</p>
        <button type="button" onClick={() => setSelected(outside.code)}>Usar {dmcStationLabel(outside.name)} como referencia regional</button>
      </>}
    </>}
    {block.mode !== "fixed" && <label>{block.mode === "suggested" ? "O elige una estación de la red DMC" : "Estación"}<select aria-label="Estación" className="block w-full rounded border p-2" value={selected} onChange={e => { setSelected(e.target.value); if (e.target.value) setMessage(""); }}>
      <option value="">Seleccionar estación</option>{options.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
    </select></label>}
    {manualChoice && station && <p className={styles.legal}>Estación elegida manualmente: es una referencia regional y no corresponde a una medición en tu ubicación exacta.</p>}
    {block.mode === "fixed" && !station && <p>Sin cobertura disponible para la estación configurada.</p>}
    <p className={styles.legal}>Una estación es una referencia. La distancia, la altitud y las condiciones locales pueden afectar su representatividad.</p>
    <p className={styles.legal}>Fuente: <a href={dmcPortal}>Dirección Meteorológica de Chile</a>.</p>
    {!forecast && <section className="rounded border p-3" aria-label="Pronóstico oficial diario DMC">
      <h3 className="font-semibold">Pronóstico oficial diario DMC</h3>
      {/* Only today's explicitly entered value is shown; absent or past values are never displayed. */}
      {block.dailyDate === localeDay && block.dailyIndex !== undefined &&
        <p>Índice UV estimado para hoy: {format.format(block.dailyIndex)} · {block.dailyDate}</p>}
      <p><a href={dmcForecastPortal}>Consultar el pronóstico oficial de la DMC</a></p>
    </section>}
    <p className={styles.legal}>{forecast ? "La medición observada es complementaria y corresponde a una estación de referencia." : "La medición observada corresponde a una estación de referencia y no sustituye el pronóstico oficial diario ni las medidas de control del DS 594."}</p>
    <p className={styles.tip}>Sigue las medidas preventivas y usa los elementos de protección definidos por tu empresa.</p>
    <small>SmartNFC UV — Prevención inteligente al alcance de un toque.</small>
  </section>;
}
