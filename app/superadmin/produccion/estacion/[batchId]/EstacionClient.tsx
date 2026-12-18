"use client";

// SmartNFC Core · P3b — estación móvil de programación y control de calidad NFC.
// Una acción clara por paso. El cliente solo captura (cámara, Web NFC) y muestra: el servidor decide.
// La URL a escribir llega del servidor junto con la autorización; el operador nunca la escribe.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { StepResponse, getStationOverview } from "../../../../../lib/production/station";
import {
  authorizeWriteAction, cancelAttemptAction, closeSessionAction, confirmRemovalAction, exportQcHistoryAction, grantReprocessAction,
  openSessionAction, postReadAction, preReadAction, recordReceptionAction, reportWriteAction, scanQrAction, sessionStateAction, stationOverviewAction,
} from "../../station-actions";
import { btnGhost, btnPrimary, card, field, label } from "../../ui";
import { chileDateTime, chileTime } from "../../../../../lib/production/time";
import { realAdapter, simAdapter, simChips, type ClientReading, type NfcAdapter, type SimControls } from "./web-nfc";

type Overview = NonNullable<Awaited<ReturnType<typeof getStationOverview>>>;
type Session = { sessionId: string; method: "WEB_NFC" | "SIMULATED" };
type PendingWrite = { attemptId: string; seq: number; ok: boolean; errorName: string | null; requestId: string };
const READ_TIMEOUT_MS = 30_000;
const WRITE_ACTIVATION_BUDGET_MS = 3_500; // la escritura Web NFC exige un gesto reciente del usuario
const rid = () => crypto.randomUUID();
const big = "w-full rounded-2xl px-5 py-5 text-lg font-black disabled:opacity-40 disabled:cursor-not-allowed";

const RESULT: Record<string, { text: string; cls: string }> = {
  APPROVED: { text: "APROBADO", cls: "bg-emerald-600 text-white" },
  REJECTED: { text: "RECHAZADO", cls: "bg-red-600 text-white" },
  BLOCKED_PRE_WRITE: { text: "BLOQUEADO", cls: "bg-red-600 text-white" },
  REVIEW: { text: "EN REVISIÓN", cls: "bg-amber-500 text-black" },
  CANCELLED: { text: "CANCELADO", cls: "bg-slate-600 text-white" },
  INTERRUPTED: { text: "INTERRUMPIDO", cls: "bg-amber-500 text-black" },
};
// Escaneo repetido de una unidad ya aprobada: el intento queda auditado, pero para el operario es un aviso, no un error.
const ALREADY = { text: "YA APROBADA", cls: "bg-sky-600 text-white" };
const resultView = (result: string, reasons: string[]) => (result === "BLOCKED_PRE_WRITE" && reasons.includes("ALREADY_APPROVED") ? ALREADY : RESULT[result] ?? { text: result, cls: "bg-slate-600 text-white" });
const NFC_HINT = "Apoya la chapita en la parte trasera del teléfono, cerca de la cámara, y no la muevas hasta que el teléfono vibre.";

export default function EstacionClient({ initial, simulationAllowed }: { initial: Overview; simulationAllowed: boolean }) {
  const batchId = initial.batch.id;
  const storeKey = `p3b.station.${batchId}`;
  const [ov, setOv] = useState(initial);
  const [session, setSession] = useState<Session | null>(null);
  const [step, setStep] = useState<StepResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needWriteTap, setNeedWriteTap] = useState(false);
  const [device, setDevice] = useState("");
  const [sim, setSim] = useState<SimControls>({ chipId: "blankA", noUid: false, failWrite: false, corruptAfterWrite: false });
  const simRef = useRef(sim); simRef.current = sim;
  const chips = useMemo(() => simChips(), []);
  const ctrl = useRef<AbortController | null>(null);
  // Resultado físico de la última escritura, por si su envío al servidor se pierde (corte de red): se puede reenviar.
  // El requestId se fija UNA vez por escritura: todo reenvío usa el mismo, así el servidor devuelve la respuesta registrada
  // si ya procesó el aviso (respuesta perdida) o lo procesa por primera vez si nunca llegó.
  const [pendingWrite, setPendingWrite] = useState<PendingWrite | null>(null);
  const simulated = session?.method === "SIMULATED";
  const adapter: NfcAdapter = useMemo(() => (simulated ? simAdapter(chips, () => simRef.current) : realAdapter()), [simulated, chips]);

  const refresh = useCallback(async () => { const r = await stationOverviewAction(batchId); if (r.ok && r.overview) setOv(r.overview); }, [batchId]);

  // Reanudación controlada: una escritura autorizada sin resultado NO se reanuda (el servidor la deja en revisión).
  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem(storeKey) : null;
    if (!saved) return;
    let s: Session; try { s = JSON.parse(saved); } catch { localStorage.removeItem(storeKey); return; }
    void sessionStateAction(s.sessionId).then(r => {
      if (!r.ok || !r.state.valid) { localStorage.removeItem(storeKey); return; }
      setSession({ sessionId: s.sessionId, method: r.state.method });
      if (r.state.interrupted) setStep(r.state.interrupted);
      else if (r.state.resumed) setStep(r.state.resumed);
      void refresh();
    });
  }, [storeKey, refresh]);

  /** Ejecuta una acción con un requestId estable: si la red falla, reintenta UNA vez con el mismo id (idempotente). */
  async function call<T extends { ok: boolean }>(name: string, fn: (requestId: string) => Promise<T>, fixedRequestId?: string): Promise<T | null> {
    if (busy) return null;
    setBusy(name); setError(null);
    const id = fixedRequestId ?? rid();
    try {
      try { return await fn(id); } catch { return await fn(id); }
    } catch { setError("Sin conexión con el servidor. Reintenta: la operación es segura de repetir."); return null; }
    finally { setBusy(null); }
  }
  function apply(r: { ok: true; step: StepResponse } | { ok: false; error: string } | null) {
    if (!r) return null;
    if (!r.ok) { setError(r.error); return null; }
    setStep(r.step);
    if (r.step.result) void refresh();
    return r.step;
  }

  // ─── Sesión ───────────────────────────────────────────────────────────────────────────────────────────
  async function startSession(method: Session["method"]) {
    const r = await call("session", () => openSessionAction(batchId, method, device.trim() || (method === "SIMULATED" ? "Simulación" : "Teléfono"), navigator.userAgent));
    if (!r) return;
    if (!r.ok) { setError(r.error); return; }
    const s = { sessionId: r.sessionId, method: r.method as Session["method"] };
    localStorage.setItem(storeKey, JSON.stringify(s)); setSession(s); setStep(null);
  }
  async function endSession() {
    if (!session) return;
    ctrl.current?.abort();
    await call("close", () => closeSessionAction(session.sessionId));
    localStorage.removeItem(storeKey); setSession(null); setStep(null); void refresh();
  }

  // ─── Paso 1: QR por cámara (sin entrada manual en el flujo ordinario) ───────────────────────────────────
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camOn, setCamOn] = useState(false);
  const [camBlockedByPolicy, setCamBlockedByPolicy] = useState(false);
  const [simQr, setSimQr] = useState("");
  const stopCamera = () => { streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null; setCamOn(false); };
  async function onQr(text: string) {
    stopCamera();
    if (!session) return;
    apply(await call("qr", id => scanQrAction(session.sessionId, text, id)));
  }
  async function startCamera() {
    const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!BD) { setError("Este navegador no puede leer QR con la cámara. Usa Chrome en Android."); return; }
    try {
      const det = new BD({ formats: ["qr_code"] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream; setCamOn(true);
      requestAnimationFrame(async () => {
        const v = videoRef.current; if (!v) return;
        v.srcObject = stream; await v.play().catch(() => undefined);
        const loop = async () => {
          if (!streamRef.current) return;
          try { const codes = await det.detect(v); if (codes.length) { void onQr(codes[0].rawValue); return; } } catch { /* siguiente cuadro */ }
          setTimeout(loop, 200);
        };
        void loop();
      });
    } catch (e) {
      stopCamera();
      // Distingue el bloqueo por Permissions-Policy del documento (p. ej. se llegó por navegación interna desde otra
      // página del panel, que envía camera=()) del permiso del navegador o de Android.
      const policy = (document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
      if ((e as Error).name === "NotAllowedError" && policy && !policy.allowsFeature("camera")) setCamBlockedByPolicy(true);
      setError(`Cámara no disponible (${(e as Error).name}).`);
    }
  }
  useEffect(() => () => stopCamera(), []);

  // ─── Pasos NFC ────────────────────────────────────────────────────────────────────────────────────────
  async function read(): Promise<ClientReading> {
    ctrl.current = new AbortController();
    try { return await adapter.readOnce(ctrl.current.signal, READ_TIMEOUT_MS); } finally { ctrl.current = null; }
  }
  async function preRead() {
    if (!session || !step || busy) return;
    setBusy("nfc"); const reading = await read(); setBusy(null);
    apply(await call("pre", id => preReadAction(session.sessionId, step.attemptId, id, step.seq, reading)));
  }
  async function program() {
    if (!session || !step) return;
    const t0 = Date.now();
    const s = apply(await call("auth", id => authorizeWriteAction(session.sessionId, step.attemptId, id, step.seq)));
    if (!s || s.step !== "WRITE_AUTHORIZED" || !s.writeUrl) return;
    if (Date.now() - t0 > WRITE_ACTIVATION_BUDGET_MS) { setNeedWriteTap(true); return; }
    await write(s);
  }
  async function write(s: StepResponse) {
    if (!session || !s.writeUrl) return;
    setNeedWriteTap(false); setBusy("nfc");
    ctrl.current = new AbortController();
    const out = await adapter.writeUrl(s.writeUrl, ctrl.current.signal);
    ctrl.current = null; setBusy(null);
    const pw: PendingWrite = { attemptId: s.attemptId, seq: s.seq, ok: out.ok, errorName: out.ok ? null : out.errorName, requestId: rid() };
    setPendingWrite(pw);
    await sendWrite(pw);
  }
  async function sendWrite(pw: PendingWrite) {
    if (!session) return;
    const r = apply(await call("write", id => reportWriteAction(session.sessionId, pw.attemptId, id, pw.seq, pw.ok, pw.errorName), pw.requestId));
    if (r) setPendingWrite(null);
  }
  async function removed() {
    if (!session || !step) return;
    apply(await call("removal", id => confirmRemovalAction(session.sessionId, step.attemptId, id, step.seq)));
  }
  async function verify() {
    if (!session || !step || busy) return;
    setBusy("nfc"); const reading = await read(); setBusy(null);
    apply(await call("post", id => postReadAction(session.sessionId, step.attemptId, id, step.seq, reading)));
  }
  async function cancel() {
    ctrl.current?.abort();
    if (!session || !step || step.result) return;
    setTimeout(async () => { apply(await call("cancel", id => cancelAttemptAction(session.sessionId, step.attemptId, id, step.seq))); }, 50);
  }
  function next() { setStep(null); setError(null); setNeedWriteTap(false); setPendingWrite(null); if (session?.method === "WEB_NFC") void startCamera(); }

  // ─── Render ───────────────────────────────────────────────────────────────────────────────────────────
  const c = ov.counts;
  const received = ov.batch.status === "RECEIVED";
  const open = step && !step.result;
  return <div className="space-y-4">
    {simulated && <div className="rounded-xl border-2 border-dashed border-amber-500 bg-amber-50 p-3 text-sm font-bold text-amber-900">
      MODO SIMULACIÓN — ningún resultado proviene de hardware real y ninguna unidad cambia de estado.</div>}
    {ov.batch.sourceKind !== "COMMERCIAL" && <div className="rounded-xl bg-slate-100 p-2 text-xs font-bold text-slate-700">LABORATORIO · lote no comercial</div>}

    <Indicators c={c} ov={ov} />

    {!received && <Reception ov={ov} onDone={refresh} />}

    {received && !session && <section className={card}>
      <h2 className="text-lg font-black">Iniciar sesión de producción</h2>
      <label className={`${label} mt-3`}>Nombre de este teléfono (obligatorio)<input className={field} value={device} maxLength={60} onChange={e => setDevice(e.target.value)} placeholder="Ej.: Redmi 13 – mesa 1" /></label>
      <p className="mt-1 text-xs text-slate-500">Queda en el registro de cada unidad, para saber con qué teléfono se programó.</p>
      <button className={`${big} mt-4 bg-blue-600 text-white`} disabled={!!busy || device.trim().length < 3} onClick={() => startSession("WEB_NFC")}>Iniciar con NFC real</button>
      {simulationAllowed && <button className={`${btnGhost} mt-3 w-full`} disabled={!!busy} onClick={() => startSession("SIMULATED")}>Iniciar sesión SIMULADA (ensayo)</button>}
    </section>}

    {session && <section className={card}>
      {!step && <div className="space-y-3">
        <h2 className="text-lg font-black">1 · Escanea el QR de UNA chapita</h2>
        <p className="text-sm">Toma una sola chapita. Pulsa el botón y apunta la cámara a su QR impreso hasta que la pantalla cambie.</p>
        {!camOn && <button className={`${big} bg-blue-600 text-white`} disabled={!!busy} onClick={startCamera}>Escanear QR</button>}
        <video ref={videoRef} className={camOn ? "w-full rounded-xl" : "hidden"} playsInline muted />
        {camOn && <button className={`${btnGhost} w-full`} onClick={stopCamera}>Detener cámara</button>}
        {simulated && <div className="rounded-xl border border-dashed border-amber-500 p-3">
          <label className={label}>SIMULACIÓN · texto del QR<input data-testid="sim-qr" className={field} value={simQr} onChange={e => setSimQr(e.target.value)} /></label>
          <button className={`${btnGhost} mt-2 w-full`} disabled={!!busy || !simQr} onClick={() => onQr(simQr)}>Simular lectura de QR</button>
        </div>}
      </div>}

      {step && <UnitCard step={step} />}

      {open && step.step === "IDENTIFIED" && <Step n={2} title="Lee el chip de ESA misma chapita">
        <p className="text-sm">{NFC_HINT}</p>
        <button className={`${big} bg-blue-600 text-white`} disabled={!!busy} onClick={preRead}>{busy === "nfc" ? "Acerca el chip…" : "Leer chip"}</button>
        {step.messages.length > 0 && <p className="text-sm text-amber-700">{step.messages.join(" ")}</p>}
      </Step>}
      {open && step.step === "PRE_READ" && step.mayWrite && <Step n={3} title="Chip vacío: programar">
        <p className="text-sm">Deja la chapita apoyada igual que antes y pulsa el botón. No la retires hasta que el teléfono vibre.</p>
        <button className={`${big} bg-blue-600 text-white`} disabled={!!busy} onClick={program}>{busy === "nfc" ? "Mantén el chip cerca…" : "Programar chip"}</button>
      </Step>}
      {open && step.step === "WRITE_AUTHORIZED" && needWriteTap && <Step n={3} title="Escritura autorizada">
        <button className={`${big} bg-blue-600 text-white`} disabled={!!busy} onClick={() => write(step)}>Escribir ahora</button>
      </Step>}
      {open && step.step === "WRITE_AUTHORIZED" && !needWriteTap && pendingWrite?.attemptId === step.attemptId && <Step n={3} title="El resultado de la escritura no llegó al servidor">
        <p className="text-sm">No vuelvas a escribir el chip. Reenvía el resultado; si no es posible, cancela: la unidad pasará a revisión.</p>
        <button className={`${big} bg-blue-600 text-white`} disabled={!!busy} onClick={() => sendWrite(pendingWrite)}>Reenviar resultado</button>
      </Step>}
      {open && (step.step === "WRITTEN" || (step.step === "PRE_READ" && step.verifyOnly)) && <Step n={4} title={step.verifyOnly ? "El chip ya tiene la URL autorizada: solo verificar" : "Escritura informada (aún NO aprobada)"}>
        <p className="text-sm">Retira la chapita y aléjala del teléfono al menos 20 cm (un palmo). Luego pulsa el botón.</p>
        <button className={`${big} bg-slate-900 text-white dark:bg-white dark:text-slate-900`} disabled={!!busy} onClick={removed}>Ya retiré el chip</button>
      </Step>}
      {open && step.step === "REMOVED" && <Step n={5} title="Verificación: vuelve a acercar la chapita">
        <p className="text-sm">{NFC_HINT} Esta lectura comprueba que quedó bien grabada.</p>
        <button className={`${big} bg-blue-600 text-white`} disabled={!!busy} onClick={verify}>{busy === "nfc" ? "Acerca el chip…" : "Verificar chip"}</button>
      </Step>}
      {open && <button className={`${btnGhost} mt-3 w-full border-red-300 text-red-700`} onClick={cancel}>Cancelar unidad</button>}

      {step?.result && <div className="mt-3 space-y-3">
        <div data-testid="result" className={`rounded-2xl p-6 text-center text-3xl font-black ${resultView(step.result, step.reasons).cls}`}>{resultView(step.result, step.reasons).text}{step.simulated ? " (SIMULADO)" : ""}</div>
        <p className="text-base font-bold">{whatNow(step.result, step.reasons)}</p>
        {step.messages.length > 0 && <ul className="list-disc pl-5 text-sm">{step.messages.map(m => <li key={m}>{m}</li>)}</ul>}
        <button className={`${big} bg-blue-600 text-white`} onClick={next}>Siguiente unidad</button>
      </div>}

      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p>}
      {camBlockedByPolicy && <div className="mt-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        La página se abrió sin el permiso de cámara de la estación. Recárgala para continuar (el avance está guardado en el servidor).
        <button type="button" onClick={() => location.reload()} className="mt-2 block w-full rounded-xl bg-amber-600 px-4 py-3 font-bold text-white">Recargar estación</button>
      </div>}
      <button className={`${btnGhost} mt-4 w-full`} disabled={!!busy} onClick={endSession}>Terminar sesión</button>
    </section>}

    {simulated && <section className="rounded-2xl border-2 border-dashed border-amber-500 bg-amber-50 p-4 text-sm text-amber-950">
      <h2 className="font-black">Panel de SIMULACIÓN (no es hardware)</h2>
      <label className={`${label} mt-2`}>Chip simulado
        <select data-testid="sim-chip" className={field} value={sim.chipId} onChange={e => setSim({ ...sim, chipId: e.target.value })}>
          {chips.map(ch => <option key={ch.id} value={ch.id}>{ch.label}</option>)}
        </select></label>
      {([["noUid", "El chip no expone UID"], ["failWrite", "La escritura falla"], ["corruptAfterWrite", "Tras escribir queda otra URL"]] as const).map(([k, t]) =>
        <label key={k} className="mt-1 flex items-center gap-2"><input type="checkbox" checked={sim[k]} onChange={e => setSim({ ...sim, [k]: e.target.checked })} /> {t}</label>)}
    </section>}

    <History ov={ov} batchId={batchId} onChange={refresh} />
  </div>;
}

/** Instrucción física en lenguaje simple para el operario, según el resultado. */
function whatNow(result: string, reasons: string[]) {
  if (result === "APPROVED") return "Lista. Deja la chapita en la caja de TERMINADAS y toma la siguiente.";
  if (reasons.includes("ALREADY_APPROVED")) return "Esta chapita ya estaba lista. Déjala en la caja de TERMINADAS. No hay que programarla de nuevo.";
  if (result === "CANCELLED") return "Cancelada. Si no se escribió nada, puedes volver a escanearla.";
  return "Aparta esta chapita en la caja de REVISIÓN y avisa al supervisor. No la vuelvas a intentar.";
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return <div className="mt-4 space-y-3"><h3 className="text-base font-black">{n} · {title}</h3>{children}</div>;
}

function UnitCard({ step }: { step: StepResponse }) {
  if (!step.unit) return <p className="text-sm font-bold text-red-700">QR sin unidad de este lote.</p>;
  const u = step.unit;
  return <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
    <div className="flex items-baseline justify-between"><span className="text-4xl font-black">#{String(u.serial).padStart(4, "0")}</span><span className="font-mono text-sm font-bold">{u.skuCode ?? "SIN SKU"}</span></div>
    {u.skuName && <div className="text-sm">{u.skuName}</div>}
    <div className="mt-1 break-all font-mono text-xs text-slate-600 dark:text-slate-400">Identidad esperada: {u.publicCode}</div>
    <div className="break-all font-mono text-[11px] text-slate-500">URL autorizada: {u.expectedUrl}</div>
    {step.simulated && <div className="mt-1 text-xs font-bold text-amber-700">Intento SIMULADO</div>}
  </div>;
}

function Indicators({ c, ov }: { c: Record<string, number>; ov: Overview }) {
  const total = ov.batch.unitCount;
  const done = c.QC_APPROVED + (c.RECONCILED ?? 0);
  const items: [string, number, string][] = [
    ["Pendientes", c.REGISTERED, "bg-slate-100 text-slate-800"],
    ["En procesamiento", c.PROGRAMMING + ov.inProcess, "bg-blue-100 text-blue-900"],
    ["Programadas sin verificar", c.PROGRAMMED, "bg-indigo-100 text-indigo-900"],
    ["Aprobadas", c.QC_APPROVED + (c.RECONCILED ?? 0), "bg-emerald-100 text-emerald-900"],
    ["En revisión", c.QC_REVIEW, "bg-amber-100 text-amber-900"],
    ["Rechazadas", c.QC_REJECTED, "bg-red-100 text-red-900"],
    ["Incidencias preventivas", ov.metrics.preventiveBlocks, "bg-orange-100 text-orange-900"],
    ["Escaneos repetidos", ov.metrics.duplicateScans, "bg-sky-100 text-sky-900"],
  ];
  return <section className={card}>
    <div className="flex items-baseline justify-between"><h2 className="font-black">Avance del lote</h2><span className="text-sm font-bold">{done} de {total} listas · faltan {c.REGISTERED}</span></div>
    <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-200"><div className="h-3 bg-emerald-500" style={{ width: `${total ? (100 * done) / total : 0}%` }} /></div>
    <div data-testid="indicators" className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
      {items.map(([k, v, cls]) => <div key={k} className={`rounded-xl p-2 ${cls}`}><div className="text-[11px] font-bold uppercase">{k}</div><div className="text-2xl font-black">{v}</div></div>)}
    </div>
    <Metrics ov={ov} />
  </section>;
}

function Metrics({ ov }: { ov: Overview }) {
  const m = ov.metrics;
  if (!m.attempts) return <p className="mt-3 text-xs text-slate-500">Sin datos de producción real todavía (los intentos simulados no se cuentan).</p>;
  const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1)} %`);
  return <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 text-xs sm:grid-cols-3">
    <dt>Intentos reales</dt><dd className="font-bold">{m.attempts}</dd>
    <dt>Rechazo de calidad</dt><dd className="font-bold">{pct(m.qualityRejectionRate)}</dd>
    <dt>Bloqueos preventivos</dt><dd className="font-bold">{m.preventiveBlocks}</dd>
    <dt>Escaneos repetidos (ya aprobadas)</dt><dd className="font-bold">{m.duplicateScans}</dd>
    <dt>Cancelaciones</dt><dd className="font-bold">{m.cancelled}</dd>
    <dt>Interrupciones</dt><dd className="font-bold">{m.interrupted}</dd>
    <dt>Reprocesos</dt><dd className="font-bold">{m.reprocessAttempts} ({pct(m.reprocessRate)})</dd>
    <dt>Tiempo mediano por unidad aprobada</dt><dd className="font-bold">{m.medianApprovedMs === null ? "—" : `${(m.medianApprovedMs / 1000).toFixed(1)} s`}</dd>
    <dt>Aprobadas por hora</dt><dd className="font-bold">{m.approvedPerHour === null ? "—" : m.approvedPerHour.toFixed(0)}</dd>
  </dl>;
}

function Reception({ ov, onDone }: { ov: Overview; onDone: () => void }) {
  const [qty, setQty] = useState(""); const [notes, setNotes] = useState(""); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true); setMsg(null);
    const r = await recordReceptionAction(ov.batch.id, Number(qty), notes || null);
    setBusy(false);
    setMsg(r.ok ? (r.complete ? "Recepción completa registrada. Estación habilitada." : `Recepción incompleta registrada (${r.received}/${r.expected}). La estación sigue bloqueada.`) : r.error);
    onDone();
  }
  return <section className={card}>
    <h2 className="text-lg font-black">Registrar recepción física</h2>
    <p className="mt-1 text-sm text-slate-600">Cantidad esperada: <b>{ov.batch.unitCount}</b>. El piloto exige recepción completa y conciliada. Recibir no implica aprobación ni disponibilidad comercial.</p>
    <label className={`${label} mt-3`}>Cantidad recibida<input data-testid="received" className={field} inputMode="numeric" value={qty} onChange={e => setQty(e.target.value.replace(/\D/g, ""))} /></label>
    <label className={`${label} mt-2`}>Observaciones<textarea className={field} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} /></label>
    <button className={`${btnPrimary} mt-3 w-full`} disabled={busy || !qty} onClick={submit}>Registrar recepción</button>
    {msg && <p className="mt-2 text-sm font-bold">{msg}</p>}
    {ov.receptions.length > 0 && <ul className="mt-3 text-xs">{ov.receptions.map(r => <li key={r.id}>{chileDateTime(r.at)} (hora de Chile) · {r.received}/{r.expected}{r.notes ? ` · ${r.notes}` : ""}</li>)}</ul>}
  </section>;
}

function History({ ov, batchId, onChange }: { ov: Overview; batchId: string; onChange: () => void }) {
  const [serial, setSerial] = useState(""); const [kind, setKind] = useState<"REPROCESS_VERIFY" | "REPROCESS_REWRITE">("REPROCESS_VERIFY");
  const [reason, setReason] = useState(""); const [msg, setMsg] = useState<string | null>(null);
  async function grant() {
    const r = await grantReprocessAction(batchId, Number(serial), kind, reason);
    setMsg(r.ok ? `Reproceso autorizado para #${serial} (un solo uso, vence ${chileDateTime(r.expiresAt)}, hora de Chile).` : r.error);
    if (r.ok) { setSerial(""); setReason(""); }
    onChange();
  }
  async function exportCsv() {
    const r = await exportQcHistoryAction(batchId);
    if (!r.ok) { setMsg(r.error); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" })); a.download = r.filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return <section className={card}>
    <div className="flex items-center justify-between"><h2 className="font-black">Historial de control de calidad</h2><button className={btnGhost} onClick={exportCsv}>Exportar CSV</button></div>
    <div data-testid="history" className="mt-2 max-h-80 overflow-auto">
      <table className="w-full table-fixed text-xs"><thead><tr className="text-left text-slate-500"><th className="w-24">Hora (Chile)</th><th className="w-14">N.º</th><th>Resultado</th></tr></thead>
        <tbody>{ov.recent.map(a => <tr key={a.id} className="border-t border-slate-100 align-top">
          <td>{chileTime(a.startedAt)}</td><td>{a.serial ?? "—"}</td>
          <td className="break-words"><b>{a.result ? resultView(a.result, a.reasons).text : "EN CURSO"}</b>{a.simulated ? " (SIMULADO)" : ""}{a.kind !== "STANDARD" ? " · reproceso" : ""}{a.messages.length ? ` · ${a.messages.join(" ")}` : ""}</td>
        </tr>)}</tbody></table>
    </div>
    <details className="mt-3"><summary className="cursor-pointer text-sm font-bold">Solo supervisor · Autorizar reproceso</summary>
      <p className="mt-1 text-xs text-slate-600">Solo unidades aprobadas, en revisión o rechazadas. Un solo uso, con vencimiento. No permite sobrescribir otra identidad ni tomar el UID de otra unidad.</p>
      <label className={`${label} mt-2`}>Número de fabricación<input className={field} inputMode="numeric" value={serial} onChange={e => setSerial(e.target.value.replace(/\D/g, ""))} /></label>
      <label className={`${label} mt-2`}>Tipo<select className={field} value={kind} onChange={e => setKind(e.target.value as typeof kind)}>
        <option value="REPROCESS_VERIFY">A · Verificar nuevamente (sin escribir)</option><option value="REPROCESS_REWRITE">B · Reprocesar escritura fallida o interrumpida</option></select></label>
      <label className={`${label} mt-2`}>Motivo (obligatorio)<textarea className={field} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button className={`${btnPrimary} mt-2 w-full`} disabled={!serial || reason.trim().length < 10} onClick={grant}>Autorizar reproceso</button>
    </details>
    {msg && <p className="mt-2 text-sm font-bold">{msg}</p>}
  </section>;
}
