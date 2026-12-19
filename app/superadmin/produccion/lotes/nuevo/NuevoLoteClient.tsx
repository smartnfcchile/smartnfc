"use client";

// SmartNFC Core · E1.2 — asistente «Nuevo lote comercial». Pasos: familia → SKU y cantidades → nombre y observaciones →
// vista previa → confirmar → archivo privado → orden de fabricación.
//
// Interrupciones: la clave de solicitud y el borrador se conservan en esta pestaña (sessionStorage). Tras una recarga o una
// pérdida de conexión el asistente consulta si la solicitud ya creó un lote y, si es así, muestra su referencia: NUNCA crea
// otro lote ni regenera códigos. El archivo privado que el usuario encuentre (p. ej. en Descargas) se verifica por su huella
// SHA-256 calculada en este equipo; su contenido no se envía.
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CreationView, getBatchCreationOptions, NewBatchResult, PlanLine } from "../../../../../lib/production/new-batch";
import { confirmPrivateFileAction, createCommercialBatchAction, findCreationAction } from "../../batch-actions";
import { normalizePrivateFileText } from "../../../../../lib/production/private-file";
import { btnGhost, btnPrimary, card, field, label } from "../../ui";

type Options = Awaited<ReturnType<typeof getBatchCreationOptions>>;
type Created = Extract<NewBatchResult, { status: "created" }>;
/** Lo que la interfaz conserva de una creación: SIN el contenido del archivo privado (solo nombre y cantidad). */
type ResultView = (Omit<Created, "privateFile"> & { privateFile: { filename: string; count: number } }) | Extract<NewBatchResult, { status: "already_created" }>;
type Draft = { step: number; line: string; qty: Record<string, string>; order: string[]; name: string; notes: string; submitted: boolean };
const KEY = "core.newBatch.requestKey", DRAFT = "core.newBatch.draft";
const pad = (n: number) => String(n).padStart(4, "0");
const steps = ["Familia", "Modelos y cantidades", "Identificación", "Vista previa"] as const;
const fmt = (iso: string) => new Intl.DateTimeFormat("es-CL", { timeZone: "America/Santiago", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));
const noop = () => () => {};

function saveFile(filename: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
/** Huella del contenido normalizado del archivo privado (igual que en el servidor). Solo la huella sale del navegador. */
async function fileDigest(text: string) {
  const data = new TextEncoder().encode(normalizePrivateFileText(text));
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(b => b.toString(16).padStart(2, "0")).join("");
}
const readDraft = (): Draft | null => { try { return JSON.parse(sessionStorage.getItem(DRAFT) ?? "null"); } catch { return null; } };
function clearSession() { sessionStorage.removeItem(KEY); sessionStorage.removeItem(DRAFT); }

function PlanTable({ plan }: { plan: (Pick<PlanLine, "sku" | "quantity" | "from" | "to"> & { key: string; name?: string })[] }) {
  return <table className="mt-3 w-full text-left text-sm"><thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr>
    <th className="py-1 pr-3">SKU</th><th className="hidden pr-3 sm:table-cell">Modelo</th><th className="pr-3">Cantidad</th><th>Numeración</th></tr></thead>
    <tbody>{plan.map(p => <tr key={p.key} className="border-t border-slate-100 dark:border-slate-800"><td className="py-1 pr-3 font-mono font-bold">{p.sku}</td>
      <td className="hidden pr-3 sm:table-cell">{p.name ?? ""}</td><td className="pr-3">{p.quantity}</td><td className="font-mono">{pad(p.from)}–{pad(p.to)}</td></tr>)}</tbody></table>;
}

/**
 * Acredita que el archivo privado ORIGINAL quedó guardado: el usuario lo selecciona desde su equipo (no se usa la copia en
 * memoria de esta página) y solo su huella SHA-256 sale del navegador.
 */
export function VerificarArchivo({ batchId, filename, onConfirmed, intro }: { batchId: string; filename: string; onConfirmed: () => void; intro?: string }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  async function onFile(f?: File) {
    if (!f) return;
    setBusy(true); setMsg(null);
    try {
      if (f.size > 2 * 1024 * 1024) { setMsg({ tone: "error", text: "Ese archivo es demasiado grande para ser el archivo privado del lote." }); return; }
      const r = await confirmPrivateFileAction({ batchId, fileSha256: await fileDigest(await f.text()) });
      if (!r.ok) { setMsg({ tone: "error", text: r.error }); return; }
      setMsg({ tone: "ok", text: "Archivo verificado: es el archivo privado original del lote. Entrega confirmada." });
      onConfirmed();
    } catch { setMsg({ tone: "error", text: "No se pudo verificar ahora. Revisa la conexión y vuelve a intentarlo." }); }
    finally { setBusy(false); }
  }
  return <div className="mt-3 rounded-xl border border-slate-300 p-3 text-sm dark:border-slate-700">
    <p>{intro ?? "Busca en la carpeta Descargas"} el archivo <b className="break-all font-mono">{filename}</b> y selecciónalo aquí.
      Se comprueba en este equipo mediante su huella: <b>el archivo no se envía</b>.</p>
    <input type="file" accept=".csv,text/csv" disabled={busy} aria-label={`Verificar archivo privado ${filename}`} className="mt-2 block w-full text-sm" onChange={e => onFile(e.target.files?.[0])} />
    {busy && <p className="mt-2 text-xs">Verificando…</p>}
    {msg && <p role={msg.tone === "error" ? "alert" : "status"} className={`mt-2 rounded-lg p-2 text-xs font-bold ${msg.tone === "ok" ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200" : "bg-red-50 text-red-800 dark:bg-red-950 dark:text-red-200"}`}>{msg.text}</p>}
  </div>;
}

const NOT_FOUND_HELP = "Si no encuentras el archivo original: no fabriques este lote ni envíes sus archivos al fabricante, y avisa al administrador. No crees otro lote para reemplazarlo.";

export default function NuevoLoteClient({ options, demo, recent }: { options: Options; demo: boolean; recent: CreationView[] }) {
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  if (!hydrated) return <section className={card}><p className="text-sm text-slate-500">Cargando asistente…</p></section>;
  return <Wizard options={options} demo={demo} recent={recent} />;
}

function Wizard({ options, demo, recent }: { options: Options; demo: boolean; recent: CreationView[] }) {
  // Solo se monta en el navegador (ver arriba): leer sessionStorage en los inicializadores es seguro.
  const [draft0] = useState(readDraft);
  // ¿Esta pestaña ya tenía una solicitud? Solo entonces hay algo que comprobar en el servidor.
  const [hadKey] = useState(() => !!sessionStorage.getItem(KEY));
  const [requestKey, setRequestKey] = useState<string>(() => {
    let k = sessionStorage.getItem(KEY);
    if (!k) { k = crypto.randomUUID(); sessionStorage.setItem(KEY, k); }
    return k;
  });
  const [step, setStep] = useState(draft0?.step ?? 0);
  const [line, setLine] = useState(draft0?.line ?? (options.lines.length === 1 ? options.lines[0].line : ""));
  const [qty, setQty] = useState<Record<string, string>>(draft0?.qty ?? {});
  const [order, setOrder] = useState<string[]>(draft0?.order ?? []);
  const [name, setName] = useState(draft0?.name ?? ""); const [notes, setNotes] = useState(draft0?.notes ?? "");
  const [busy, setBusy] = useState(false);
  // Estado de la comprobación de la solicitud: en curso, consultada y no encontrada, o imposible de consultar (conexión).
  const [lookup, setLookup] = useState<"checking" | "notFound" | "failed" | "idle">(hadKey ? "checking" : "idle");
  const checking = lookup === "checking";
  const [error, setError] = useState<{ text: string; restart?: boolean } | null>(null);
  const [result, setResult] = useState<ResultView | null>(null);
  const [recovered, setRecovered] = useState<CreationView | null>(null);
  const [privateCsv, setPrivateCsv] = useState<{ filename: string; csv: string; count: number } | null>(null);
  const [delivered, setDelivered] = useState(false);
  const [list, setList] = useState(recent);
  const [verifying, setVerifying] = useState<string | null>(null);

  // Borrador de esta pestaña: una recarga conserva exactamente la misma solicitud.
  useEffect(() => {
    if (result || recovered) return;
    const d: Draft = { step, line, qty, order, name, notes, submitted: busy || checking || !!readDraft()?.submitted };
    sessionStorage.setItem(DRAFT, JSON.stringify(d));
  }, [step, line, qty, order, name, notes, busy, checking, result, recovered]);

  /** Consulta la solicitud: "found" (lote creado), "notFound" (consultada correctamente, no existe) o "failed" (no se pudo consultar). */
  async function checkRequest(key: string): Promise<"found" | "notFound" | "failed"> {
    try {
      const r = await findCreationAction(key);
      if (!r.ok) return "failed";
      if (!r.creation) return "notFound";
      setRecovered(r.creation); setDelivered(r.creation.delivered);
      return "found";
    } catch { return "failed"; }
  }
  // Tras una recarga: si esta solicitud ya creó un lote, mostrar su referencia (sin crear otro ni regenerar nada). Si la
  // creación anterior se envió, se reintenta brevemente por si el servidor aún la estaba confirmando.
  const recheck = async () => {
    setLookup("checking");
    let state: "found" | "notFound" | "failed" = "failed";
    for (let i = 0; i < (readDraft()?.submitted ? 3 : 1); i++) {
      if (i) await new Promise(r => setTimeout(r, 1500));
      state = await checkRequest(requestKey);
      if (state !== "notFound") break;
    }
    setLookup(state === "found" ? "idle" : state);
  };
  useEffect(() => {
    if (!hadKey) return;
    let alive = true;
    (async () => {
      let state: "found" | "notFound" | "failed" = "failed";
      for (let i = 0; i < (draft0?.submitted ? 3 : 1); i++) {
        if (i) await new Promise(r => setTimeout(r, 1500));
        if (!alive) return;
        state = await checkRequest(requestKey);
        if (state !== "notFound") break;
      }
      if (alive) setLookup(state === "found" ? "idle" : state);
    })();
    return () => { alive = false; };
    // Solo al montar: la clave y el borrador iniciales.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mientras el archivo privado esté solo en esta página y sin confirmar, avisar antes de cerrarla.
  useEffect(() => {
    if (!privateCsv || delivered) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [privateCsv, delivered]);

  const skus = options.skus.filter(s => s.line === line);
  const plan = useMemo(() => {
    const out: (Options["skus"][number] & { quantity: number; from: number; to: number })[] = [];
    for (const id of order) {
      const n = Number(qty[id]); const s = options.skus.find(x => x.id === id);
      if (!s || !Number.isSafeInteger(n) || n < 1) continue;
      const from = out.length ? out[out.length - 1].to + 1 : 1;
      out.push({ ...s, quantity: n, from, to: from + n - 1 });
    }
    return out;
  }, [order, qty, options.skus]);
  const total = plan.reduce((n, p) => n + p.quantity, 0);
  const setQ = (id: string, v: string) => {
    const clean = v.replace(/\D/g, "").slice(0, 4);
    setQty(q => ({ ...q, [id]: clean }));
    setOrder(o => clean && Number(clean) > 0 ? (o.includes(id) ? o : [...o, id]) : o.filter(x => x !== id));
  };
  const canNext = [!!line, plan.length > 0 && total <= options.maxUnits, name.trim().length > 0 && name.trim().length <= 80 && notes.length <= 500, true][step];

  function startNew() {
    clearSession();
    const k = crypto.randomUUID(); sessionStorage.setItem(KEY, k); setRequestKey(k);
    setResult(null); setRecovered(null); setPrivateCsv(null); setDelivered(false); setError(null); setLookup("idle");
    setStep(0); setQty({}); setOrder([]); setName(""); setNotes("");
  }

  async function create() {
    if (busy) return;
    setBusy(true); setError(null); setLookup("idle");
    sessionStorage.setItem(DRAFT, JSON.stringify({ step, line, qty, order, name, notes, submitted: true }));
    try {
      const r = await createCommercialBatchAction({ line, label: name, notes: notes.trim() || null, lines: plan.map(p => ({ skuId: p.id, quantity: p.quantity })), requestKey });
      if (!r.ok) {
        if ("uncertain" in r && r.uncertain) {
          // El servidor falló sin poder garantizar el resultado: el lote pudo crearse. Consultar; nunca decir «no se creó».
          const state = await checkRequest(requestKey);
          setLookup(state === "found" ? "idle" : state);
          return;
        }
        setError({ text: r.error, restart: /otro lote con datos distintos/.test(r.error) }); return;
      }
      if (r.result.status === "created") {
        // El contenido del archivo privado vive SOLO en privateCsv (para descargar de nuevo) y se borra al verificarlo.
        const { filename, csv, count } = r.result.privateFile;
        setResult({ ...r.result, privateFile: { filename, count } }); setPrivateCsv({ filename, csv, count }); saveFile(filename, csv);
      } else if (await checkRequest(requestKey) !== "found") setResult(r.result);
    } catch {
      // La respuesta no llegó: el lote pudo crearse igual. Consultar antes de sugerir nada; nunca reintentar solo.
      const state = await checkRequest(requestKey);
      setLookup(state === "found" ? "idle" : state);
    } finally { setBusy(false); }
  }

  const recentList = <RecentList list={list} verifying={verifying} setVerifying={setVerifying}
    onConfirmed={id => setList(l => l.map(c => c.batchId === id ? { ...c, delivered: true } : c))} />;

  if (checking) return <><section className={card}><p className="text-sm font-bold">Comprobando si la solicitud anterior ya creó un lote…</p>
    <p className="mt-1 text-xs text-slate-500">No cierres esta página. No se creará ningún lote nuevo mientras se comprueba.</p></section>{recentList}</>;

  // Incertidumbre: no se pudo consultar. Se conserva la MISMA solicitud y no se permite crear hasta poder comprobar.
  if (lookup === "failed" && !result && !recovered) return <><section className={card}>
    <div role="alert" className="rounded-xl border-2 border-amber-400 bg-amber-50 p-4 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
      <p className="font-black">No se pudo comprobar si el lote ya fue creado</p>
      <p className="mt-1">Hay un problema de conexión con SmartNFC. El lote <b>pudo haberse creado</b>: por seguridad no se puede crear nada hasta comprobarlo.
        Se conserva la misma solicitud, así que reintentar nunca duplicará el lote.</p>
      <button type="button" className={`${btnPrimary} mt-3`} onClick={recheck}>Reintentar la comprobación</button>
    </div></section>{recentList}</>;

  if (result?.status === "created") {
    return <><section className={card}>
      <p className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">Lote creado</p>
      <h2 className="mt-1 font-mono text-2xl font-black text-slate-950 dark:text-white">{result.ref}</h2>
      <p className="mt-1 text-sm">{result.unitCount} unidades numeradas de 0001 a {pad(result.unitCount)}, registradas en SmartNFC Core.</p>
      <div className="mt-4 rounded-xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950 dark:text-red-100">
        <p className="font-black">Archivo PRIVADO de códigos de activación: se entrega UNA sola vez</p>
        <p className="mt-1">Se descargó <b className="break-all">{result.privateFile.filename}</b> ({result.privateFile.count} códigos). Guárdalo en un lugar seguro y sin conexión.
          Sirve para generar las tarjetas de activación. <b>No lo envíes al fabricante de las chapitas</b> ni lo adjuntes junto a los archivos públicos.
          Si se pierde, no se puede recuperar.</p>
        {privateCsv && <button type="button" className={`${btnGhost} mt-3 bg-white`} onClick={() => saveFile(privateCsv.filename, privateCsv.csv)}>Descargar de nuevo</button>}
        {!delivered ? <>
          <p className="mt-3 font-black">Para continuar, acredita que el archivo quedó guardado:</p>
          <VerificarArchivo batchId={result.batchId} filename={result.privateFile.filename} intro="Abre la carpeta donde lo guardaste, busca"
            onConfirmed={() => { setDelivered(true); setPrivateCsv(null); clearSession(); }} />
        </> : <p className="mt-3 font-bold">Archivo guardado verificado y auditado. Ya no está en la memoria de esta página.</p>}
      </div>
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{error.text}</p>}
      <PlanTable plan={result.plan.map(p => ({ ...p, key: p.skuId }))} />
      <Continue batchId={result.batchId} delivered={delivered} onNew={startNew} />
    </section>{recentList}</>;
  }

  const shown = recovered ?? (result?.status === "already_created" ? { ...result, label: name, notes: null, createdAt: "" } : null);
  if (shown) {
    return <><section className={card}>
      <p className="text-xs font-bold uppercase tracking-wider text-sky-700 dark:text-sky-400">{delivered ? "Lote ya creado con esta solicitud" : "Lote creado: su archivo privado no fue recibido o no está verificado"}</p>
      <h2 className="mt-1 font-mono text-2xl font-black text-slate-950 dark:text-white">{shown.ref}</h2>
      <p className="mt-1 text-sm">{shown.label}{shown.createdAt && ` · creado el ${fmt(shown.createdAt)}`} · {shown.unitCount} unidades</p>
      <p className="mt-2 text-sm">La solicitud ya se había procesado (doble clic, recarga, pérdida de conexión o reintento): <b>no se creó otro lote ni se cambiaron sus códigos</b>.</p>
      {delivered
        ? <p className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">Entrega del archivo privado confirmada.</p>
        : <div className="mt-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            <p className="font-black">Falta confirmar que tienes el archivo privado de este lote</p>
            <p className="mt-1">El archivo se entrega solo en la primera respuesta y probablemente ya se descargó.</p>
            <VerificarArchivo batchId={shown.batchId} filename={shown.privateFilename} onConfirmed={() => { setDelivered(true); clearSession(); }} />
            <p className="mt-2 text-xs">{NOT_FOUND_HELP}</p>
          </div>}
      <PlanTable plan={shown.plan.map(p => ({ ...p, key: p.skuId, name: p.name }))} />
      <Continue batchId={shown.batchId} delivered={delivered} onNew={startNew} />
    </section>{recentList}</>;
  }

  return <><section className={card}>
    {demo && <p className="mb-3 rounded-xl border-2 border-dashed border-amber-500 bg-amber-50 p-2 text-sm font-bold text-amber-900">ENTORNO DE DEMOSTRACIÓN: los lotes comerciales solo se crean en producción.</p>}
    {lookup === "notFound" && <div role="status" className="mb-3 rounded-xl border border-sky-300 bg-sky-50 p-3 text-sm text-sky-950 dark:bg-sky-950 dark:text-sky-100">
      <p className="font-black">Comprobado: la solicitud anterior no creó ningún lote</p>
      <p className="mt-1">SmartNFC respondió correctamente y no existe ningún lote con esta solicitud. Revisa los datos y pulsa «Crear lote» cuando quieras:
        se usará la misma solicitud, así que nunca se crearán dos lotes.</p></div>}
    <ol className="flex flex-wrap gap-2 text-xs font-bold">{steps.map((s, i) => <li key={s} className={`rounded-full px-3 py-1 ${i === step ? "bg-blue-600 text-white" : i < step ? "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-200" : "bg-slate-100 text-slate-500 dark:bg-slate-800"}`}>{i + 1}. {s}</li>)}</ol>

    {step === 0 && <div className="mt-4 space-y-2">
      <h2 className="text-lg font-black">¿Qué familia de productos vas a fabricar?</h2>
      {options.lines.map(l => <label key={l.line} className={`flex items-center gap-3 rounded-xl border p-3 ${line === l.line ? "border-blue-500 bg-blue-50 dark:bg-blue-950" : "border-slate-300 dark:border-slate-700"}`}>
        <input type="radio" name="line" checked={line === l.line} onChange={() => { setLine(l.line); setQty({}); setOrder([]); }} /> <span className="font-bold">{l.name}</span></label>)}
      <p className="text-xs text-slate-500">Otras familias aparecerán aquí cuando se habiliten.</p>
    </div>}

    {step === 1 && <div className="mt-4">
      <h2 className="text-lg font-black">Modelos (SKU) y cantidades</h2>
      <p className="text-sm text-slate-600 dark:text-slate-400">Escribe cuántas unidades de cada modelo. Solo se pueden fabricar modelos con ficha <b>confirmada</b>. Máximo {options.maxUnits} unidades por lote.</p>
      <div className="mt-3 space-y-2">{skus.map(s => <div key={s.id} className={`grid grid-cols-[1fr_6rem] items-center gap-3 rounded-xl border p-3 ${s.selectable ? "border-slate-300 dark:border-slate-700" : "border-dashed border-slate-300 opacity-60 dark:border-slate-700"}`}>
        <div><p className="font-mono text-sm font-bold">{s.sku}</p><p className="text-sm">{s.name}</p>
          <p className="text-xs text-slate-500">{[s.widthMm && `${s.widthMm} mm`, s.material, s.chipModel].filter(Boolean).join(" · ") || "Sin ficha técnica"}{!s.selectable && " · Ficha por confirmar en el Catálogo"}</p></div>
        <input aria-label={`Cantidad ${s.sku}`} className={`${field} text-right`} inputMode="numeric" disabled={!s.selectable} value={qty[s.id] ?? ""} placeholder="0" onChange={e => setQ(s.id, e.target.value)} />
      </div>)}</div>
      <p className={`mt-3 text-right text-sm font-black ${total > options.maxUnits ? "text-red-700" : ""}`}>Total: {total} unidades{total > options.maxUnits ? ` (máximo ${options.maxUnits})` : ""}</p>
    </div>}

    {step === 2 && <div className="mt-4 space-y-3">
      <h2 className="text-lg font-black">Identificación del lote</h2>
      <label className={label}>Nombre del lote (obligatorio)<input className={field} maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="Ej.: Primer lote comercial Pet, diciembre 2026" /></label>
      <label className={label}>Observaciones (opcional)<textarea className={field} maxLength={500} rows={3} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej.: Prueba física de las 10 primeras unidades antes de continuar." /></label>
      <p className="text-xs text-slate-500">No escribas nombres de proveedores, precios ni datos de clientes: el lote es igual para cualquier fabricante.</p>
    </div>}

    {step === 3 && <div className="mt-4">
      <h2 className="text-lg font-black">Revisa antes de crear</h2>
      <dl className="mt-2 grid grid-cols-[7rem_1fr] gap-y-1 text-sm sm:grid-cols-[9rem_1fr]"><dt className="text-slate-500">Familia</dt><dd className="font-bold">{options.lines.find(l => l.line === line)?.name}</dd>
        <dt className="text-slate-500">Nombre</dt><dd className="font-bold">{name.trim()}</dd>{notes.trim() && <><dt className="text-slate-500">Observaciones</dt><dd>{notes.trim()}</dd></>}
        <dt className="text-slate-500">Total</dt><dd className="font-black">{total} unidades</dd></dl>
      <PlanTable plan={plan.map(p => ({ ...p, key: p.id }))} />
      <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        Al crear el lote se descargará <b>una sola vez</b> el archivo privado con los códigos de activación. Ten listo un lugar seguro para guardarlo.
        La referencia del lote (PET-COM-…) se asigna al crearlo. Si la conexión se corta, vuelve a esta página: el asistente mostrará el lote ya creado.</div>
    </div>}

    {error && <div role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800 dark:bg-red-950 dark:text-red-200">{error.text}
      {error.restart && <button type="button" className={`${btnGhost} mt-2 bg-white`} onClick={startNew}>Empezar un lote nuevo</button>}</div>}
    <div className="mt-5 flex justify-between gap-2">
      <button type="button" className={btnGhost} disabled={step === 0 || busy} onClick={() => setStep(s => s - 1)}>Atrás</button>
      {step < 3 ? <button type="button" className={btnPrimary} disabled={!canNext} onClick={() => { setError(null); setStep(s => s + 1); }}>Continuar</button>
        : <button type="button" className={btnPrimary} disabled={busy || !plan.length} onClick={create}>{busy ? "Creando lote…" : `Crear lote de ${total} unidades`}</button>}
    </div>
  </section>{recentList}</>;
}

function Continue({ batchId, delivered, onNew }: { batchId: string; delivered: boolean; onNew: () => void }) {
  return <>
    <div className="mt-4 flex flex-wrap gap-2">
      <a href={`/superadmin/produccion/lotes/${batchId}/orden`} aria-disabled={!delivered} onClick={e => { if (!delivered) e.preventDefault(); }}
        className={`${btnPrimary} ${!delivered ? "pointer-events-none opacity-40" : ""}`}>Ir a la orden de fabricación</a>
      <a href={`/superadmin/produccion/lotes/${batchId}`} className={btnGhost}>Ver ficha del lote</a>
      <button type="button" className={btnGhost} onClick={onNew}>{delivered ? "Crear otro lote" : "Crear otro lote distinto"}</button>
    </div>
    {!delivered && <p className="mt-2 text-xs text-slate-500">Para continuar a la orden, confirma primero que tienes el archivo privado.
      «Crear otro lote distinto» es para una fabricación diferente: no lo uses para reemplazar este lote.</p>}
  </>;
}

function RecentList({ list, verifying, setVerifying, onConfirmed }: { list: CreationView[]; verifying: string | null; setVerifying: (id: string | null) => void; onConfirmed: (id: string) => void }) {
  if (!list.length) return null;
  return <section className={`${card} mt-6`}>
    <h2 className="text-lg font-black text-slate-950 dark:text-white">Lotes creados recientemente</h2>
    <p className="text-sm text-slate-600 dark:text-slate-400">Si una creación se interrumpió, reconoce aquí tu lote por su nombre, fecha y cantidad.</p>
    <ul className="mt-3 divide-y divide-slate-100 dark:divide-slate-800">{list.map(c => <li key={c.batchId} className="py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><p className="font-mono text-sm font-black">{c.ref}</p><p className="text-sm">{c.label}</p>
          <p className="text-xs text-slate-500">{fmt(c.createdAt)} · {c.unitCount} unidades · {c.plan.map(p => `${p.sku} ×${p.quantity}`).join(", ")}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {c.delivered ? <span className="rounded-full bg-emerald-100 px-2 py-1 text-xs font-bold text-emerald-800">Archivo privado confirmado</span>
            : <><span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-bold text-amber-900">Archivo privado sin confirmar</span>
              <button type="button" className={btnGhost} onClick={() => setVerifying(verifying === c.batchId ? null : c.batchId)}>Verificar archivo</button></>}
          <a href={`/superadmin/produccion/lotes/${c.batchId}`} className="text-xs font-bold text-blue-700 hover:underline">Ficha</a>
        </div>
      </div>
      {verifying === c.batchId && !c.delivered && <><VerificarArchivo batchId={c.batchId} filename={c.privateFilename} onConfirmed={() => onConfirmed(c.batchId)} />
        <p className="mt-2 text-xs text-slate-500">{NOT_FOUND_HELP}</p></>}
    </li>)}</ul>
  </section>;
}
