"use client";

import { useEffect, useRef, useState } from "react";
import type { CampaignBlock } from "../../lib/soluciones/campaign-content";
import { dmcBand, dmcBands, dmcCoverageKm, dmcForecastPortal, dmcGeoMessages, dmcPortal, dmcQuality, dmcStationLabel, dmcStationOptions, locateDmcStation, type DmcStation } from "../../lib/soluciones/dmc-uv";
import { locateOnce } from "../../lib/soluciones/smartnfc-geo";
import styles from "./CampaignUvPremium.module.css";

type Block = Extract<CampaignBlock, { type: "uv-dmc" }>;
const format = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });

export default function CampaignUvDmc({ block, stations }: { block: Block; stations: DmcStation[] }) {
  const [selected, setSelected] = useState("");
  const [suggestion, setSuggestion] = useState<{ code: string; km: number } | null>(null);
  const [outside, setOutside] = useState<{ code: string; name: string; km: number } | null>(null);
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
    setMessage("Buscando una estación de referencia…");
    const result = await locateDmcStation(stations, () => locateOnce({ maxAccuracyMeters: 500, timeoutMs: 10000 }),
      () => setMessage("Confirmando tu ubicación…"));
    if (result.kind === "failure") setMessage(dmcGeoMessages[result.status]);
    else if (result.kind === "match") { setSuggestion({ code: result.code, km: result.km }); setMessage(""); }
    else { setOutside({ code: result.code, name: result.name, km: result.km }); setMessage(""); }
  }
  const point = (angle: number) => [120 - 96 * Math.cos(angle), 110 - 96 * Math.sin(angle)].map(n => n.toFixed(3));
  return <section className={styles.card} aria-label="Índice UV observado">
    <div className={styles.top}><div><h2>Índice UV observado</h2><small>{station ? dmcStationLabel(station.name) : "Red nacional DMC"}</small></div>
      <span>{!station && block.mode !== "fixed" ? "SELECCIONA TU ESTACIÓN" : status === "recent" ? "RECIENTE" : status === "stale" ? "NO ACTUALIZADO" : "SIN DATOS"}</span></div>
    <div className={styles.gauge}>
      <svg viewBox="0 0 240 116" aria-hidden="true">
        {dmcBands.map(({ color }, i) => <path key={color} d={`M ${point(Math.PI * (i * .2 + .025)).join(" ")} A 96 96 0 0 1 ${point(Math.PI * ((i + 1) * .2 - .025)).join(" ")}`} stroke={color} fill="none" strokeWidth="12" strokeLinecap="round" />)}
        {band >= 0 && <circle cx={point(Math.PI * (.1 + .2 * band))[0]} cy={point(Math.PI * (.1 + .2 * band))[1]} r="7" fill="white" stroke="#102743" strokeWidth="2" />}
      </svg>
      <div><strong>{status === "recent" && reading ? format.format(reading.value) : "—"}</strong><small>Medición de estación</small></div>
    </div>
    <p role="status" className="text-center font-semibold" style={{ color: band >= 0 && (band === 3 || band === 4) ? "white" : "#111827", backgroundColor: dmcBands[band]?.color ?? "#e2e8f0" }}>
      {label ? `Riesgo ${label.toLowerCase()}` : station ? status === "stale" ? "No actualizado" : "Sin datos"
        : block.mode === "fixed" ? "Sin datos" : outside ? "Fuera de cobertura" : "Selecciona tu estación"}
    </p>
    {reading && <p>{status === "stale" ? "Última medición registrada" : "Hora de medición"}: {new Intl.DateTimeFormat("es-CL", {
      timeZone: block.timezone, dateStyle: "short", timeStyle: "short",
    }).format(new Date(reading.at))} ({block.timezone})</p>}
    {block.mode === "suggested" && <>
      <button type="button" disabled={!stations.length || locating} aria-busy={locating} onClick={locate}>{locating ? "Buscando ubicación…" : "Usar mi ubicación"}</button>
      {message && <p role="status">{message}</p>}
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
    <section className="rounded border p-3" aria-label="Pronóstico oficial diario DMC">
      <h3 className="font-semibold">Pronóstico oficial diario DMC</h3>
      {/* Only today's explicitly entered value is shown; absent or past values are never displayed. */}
      {block.dailyDate === localeDay && block.dailyIndex !== undefined &&
        <p>Índice UV estimado para hoy: {format.format(block.dailyIndex)} · {block.dailyDate}</p>}
      <p><a href={dmcForecastPortal}>Consultar el pronóstico oficial de la DMC</a></p>
    </section>
    <p className={styles.legal}>La medición observada corresponde a una estación de referencia y no sustituye el pronóstico oficial diario ni las medidas de control del DS 594.</p>
    <p className={styles.tip}>Sigue las medidas preventivas y usa los elementos de protección definidos por tu empresa.</p>
    <small>SmartNFC UV — Prevención inteligente al alcance de un toque.</small>
  </section>;
}
