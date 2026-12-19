"use client";

// SmartNFC Core · P2a. Validación del CSV público y creación del manifiesto de un lote, 100 % en el navegador: sin llamadas al servidor, sin almacenamiento y
// sin registros. Desde E1.8 NO genera planchas: los archivos de fabricación salen solo de una orden emitida. Rechaza archivos de códigos privados sin conservar su contenido.
import { useMemo, useState } from "react";
import Link from "next/link";
import {
  createManifest, crossCheck, parseManifest, parsePetPublicCsv, serializeManifest,
  type Issue, type Manifest, type PublicCsv,
} from "../../../../lib/production/pet-manifest";
import { serialText } from "../../../../lib/production/qr-sheet";

const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900";
const field = "mt-1 w-full rounded-xl border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-950 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white";
const btn = "inline-flex items-center justify-center rounded-xl px-4 py-2.5 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-40";
const label = "block text-xs font-bold text-slate-600 dark:text-slate-300";

type CsvState = { name: string; result: ReturnType<typeof parsePetPublicCsv> } | null;
type ManifestState = { name: string; result: Awaited<ReturnType<typeof parseManifest>> } | null;

function save(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function Issues({ title, items, tone }: { title: string; items: Issue[]; tone: "error" | "warn" }) {
  if (!items.length) return null;
  const cls = tone === "error" ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200" : "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200";
  return <div role={tone === "error" ? "alert" : "status"} className={`mt-3 rounded-xl border p-3 text-xs ${cls}`}>
    <p className="font-black">{title} ({items.length}{items.length >= 200 ? "+" : ""})</p>
    <ul className="mt-1 max-h-48 list-disc space-y-0.5 overflow-auto pl-4">{items.map((e, i) => <li key={i}>{e.line ? `Línea ${e.line}: ` : ""}{e.message}</li>)}</ul>
  </div>;
}

function Num({ name, value, onChange, min, max, step = 0.5, unit }: { name: string; value: number | undefined; onChange: (v: number | undefined) => void; min: number; max: number; step?: number; unit: string }) {
  return <label className={label}>{name} ({unit})
    <input type="number" inputMode="decimal" className={field} value={value ?? ""} min={min} max={max} step={step}
      onChange={e => onChange(e.target.value === "" ? undefined : Number(e.target.value))} />
  </label>;
}

export default function FabricacionClient() {
  const [csv, setCsv] = useState<CsvState>(null);
  const [mf, setMf] = useState<ManifestState>(null);
  const [created, setCreated] = useState<Manifest | null>(null);
  const [expected, setExpected] = useState<number | undefined>(undefined);
  const [approved, setApproved] = useState("");
  const [fileError, setFileError] = useState("");

  async function loadCsv(file: File | undefined) {
    setFileError(""); setCreated(null);
    if (!file) return setCsv(null);
    if (file.size > 2 * 1024 * 1024) { setCsv(null); return setFileError("El CSV supera 2 MB."); }
    // El texto vive solo en esta función: el estado guarda el resultado validado (datos públicos), nunca el archivo.
    setCsv({ name: file.name, result: parsePetPublicCsv(await file.text(), { expectedCount: expected }) });
  }
  async function loadManifest(file: File | undefined) {
    setFileError(""); setCreated(null);
    if (!file) return setMf(null);
    setMf({ name: file.name, result: await parseManifest(await file.text(), { approvedSha256: approved || undefined }) });
  }

  const csvOk: PublicCsv | null = csv?.result.ok ? csv.result.value : null;
  const loadedManifest: Manifest | null = mf?.result.ok ? mf.result.value : null;
  const manifest = loadedManifest ?? created;
  const cross = useMemo(() => (loadedManifest && csvOk ? crossCheck(loadedManifest, csvOk) : []), [loadedManifest, csvOk]);
  const integrityErrors = [
    ...(csv && !csv.result.ok ? csv.result.errors : []),
    ...(mf && !mf.result.ok ? mf.result.errors : []),
    ...cross,
  ];
  async function onCreateManifest() {
    if (!csvOk) return;
    setCreated(await createManifest(csvOk));
  }
  return <div className="space-y-5">
    {/* 1. Archivos */}
    <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">1. Archivos del lote</h2>
      <p className="mt-1 text-xs text-slate-500">Usa solo el <b>CSV público</b> («CSV público» en SmartNFC Pet). El archivo de códigos privados se rechaza y nunca debe cargarse aquí.</p>
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <label className={label}>CSV público del lote
          <input type="file" accept=".csv,text/csv" className={field} onChange={e => void loadCsv(e.target.files?.[0])} />
        </label>
        <label className={label}>Manifiesto aprobado (opcional, para reutilizarlo)
          <input type="file" accept=".json,application/json" className={field} onChange={e => void loadManifest(e.target.files?.[0])} />
        </label>
        <Num name="Cantidad esperada (opcional)" unit="unidades" value={expected} onChange={setExpected} min={1} max={5000} step={1} />
        <label className={label}>Huella SHA-256 aprobada (opcional)
          <input className={`${field} font-mono`} value={approved} onChange={e => setApproved(e.target.value.trim())} placeholder="64 caracteres hexadecimales" spellCheck={false} />
        </label>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">La cantidad esperada y la huella aprobada se aplican al cargar el archivo: indícalas antes de seleccionarlo.</p>
      {fileError && <p role="alert" className="mt-3 text-sm font-bold text-red-600">{fileError}</p>}
    </section>

    {/* 2. Validación */}
    {(csv || mf) && <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">2. Validación</h2>
      <div className="mt-3 grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
        {csv && <Stat k="CSV" v={csv.result.ok ? "Válido" : "Con errores"} bad={!csv.result.ok} />}
        {csvOk && <><Stat k="Lote" v={csvOk.ref} mono /><Stat k="Identificación" v={csvOk.label} /><Stat k="Unidades en el CSV" v={String(csvOk.rows.length)} /></>}
        {csvOk && <Stat k="Estados" v={Object.entries(csvOk.statusCounts).map(([s, n]) => `${s} ${n}`).join(" · ")} />}
        {mf && <Stat k="Manifiesto" v={mf.result.ok ? "Íntegro" : "Rechazado"} bad={!mf.result.ok} />}
        {loadedManifest && csvOk && <Stat k="Manifiesto ↔ CSV" v={cross.length ? `${cross.length} diferencias` : "Coinciden"} bad={!!cross.length} />}
      </div>
      {csv && <Issues title="Errores del CSV" items={csv.result.ok ? [] : csv.result.errors} tone="error" />}
      {csv && <Issues title="Avisos del CSV" items={csv.result.warnings} tone="warn" />}
      {mf && <Issues title="Errores del manifiesto" items={mf.result.ok ? [] : mf.result.errors} tone="error" />}
      {mf && <Issues title="Avisos del manifiesto" items={mf.result.warnings} tone="warn" />}
      <Issues title="Diferencias entre manifiesto y CSV" items={cross} tone="error" />
    </section>}

    {/* 3. Manifiesto */}
    {(csvOk || loadedManifest) && <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">3. Manifiesto de fabricación</h2>
      <p className="mt-1 text-xs text-slate-500">Fija definitivamente número de fabricación ↔ código público ↔ URL QR ↔ URL NFC. Una vez aprobado para fabricación, reutiliza siempre el mismo archivo: los números no se recalculan.</p>
      {!manifest && mf && <p className="mt-4 text-sm font-bold text-red-600">El manifiesto cargado fue rechazado. No se crea uno nuevo mientras exista un manifiesto cargado: corrige o reemplaza el archivo.</p>}
      {!manifest && !mf && csvOk && <button type="button" onClick={() => void onCreateManifest()} className={`${btn} mt-4 bg-blue-600 text-white hover:bg-blue-500`}>Crear manifiesto ({csvOk.rows.length} unidades)</button>}
      {manifest && <div className="mt-4 space-y-3 text-sm">
        <p className="text-slate-700 dark:text-slate-300">{loadedManifest ? <>Manifiesto cargado: <b>{mf?.name}</b></> : <>Manifiesto nuevo creado desde el CSV (numeración por orden del código público).</>}</p>
        <div className="grid gap-3 sm:grid-cols-3"><Stat k="Lote" v={manifest.batch.ref} mono /><Stat k="Unidades" v={`${manifest.unitCount} (0001–${serialText(manifest.units[manifest.unitCount - 1])})`} /><Stat k="Primera / última" v={`${manifest.units[0].publicCode.slice(0, 6)}… / ${manifest.units[manifest.unitCount - 1].publicCode.slice(0, 6)}…`} mono /></div>
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950"><p className="text-xs font-bold text-slate-500">Huella SHA-256 del manifiesto</p><p className="mt-1 break-all font-mono text-xs text-slate-950 dark:text-white">{manifest.sha256}</p>
          {approved && <p className={`mt-1 text-xs font-bold ${approved.toLowerCase() === manifest.sha256 ? "text-emerald-600" : "text-red-600"}`}>{approved.toLowerCase() === manifest.sha256 ? "Coincide con la huella aprobada." : "No coincide con la huella aprobada."}</p>}</div>
        <button type="button" disabled={integrityErrors.length > 0} onClick={() => save(`${manifest.batch.ref}-manifiesto.json`, serializeManifest(manifest), "application/json")} className={`${btn} border border-blue-300 text-blue-700 hover:bg-blue-50 dark:border-blue-800 dark:text-blue-300`}>Descargar manifiesto público (.json)</button>
      </div>}
    </section>}

    {manifest && <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">4. Siguiente paso</h2>
      <p className="mt-2 text-sm text-slate-700 dark:text-slate-300">El manifiesto sirve para registrar el lote; no es un archivo para el proveedor. Las planchas de QR se descargan únicamente desde una <b>orden de fabricación emitida</b>, que comprueba el lote, los modelos y las unidades.</p>
      <div className="mt-4 flex flex-wrap gap-2">
        <Link href="/superadmin/produccion/lotes" className={`${btn} bg-blue-600 text-white hover:bg-blue-500`}>Registrar el lote</Link>
        <Link href="/superadmin/produccion/ordenes" className={`${btn} border border-slate-300 dark:border-slate-700`}>Ver órdenes de fabricación</Link>
      </div>
    </section>}
  </div>;
}

function Stat({ k, v, mono, bad }: { k: string; v: string; mono?: boolean; bad?: boolean }) {
  return <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{k}</p>
    <p className={`mt-1 break-all text-sm font-bold ${bad ? "text-red-600" : "text-slate-950 dark:text-white"} ${mono ? "font-mono text-xs" : ""}`}>{v}</p>
  </div>;
}
