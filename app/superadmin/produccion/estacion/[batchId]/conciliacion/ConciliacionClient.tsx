"use client";

// SmartNFC Core · P3c — estación móvil de conciliación: 1) QR de la chapita → 2) leer su chip (sin escribir) →
// 3) QR de control de la tarjeta de activación. El cliente solo captura y muestra: el servidor decide.
// Nunca se escanea ni se escribe el código privado de la tarjeta.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReconcileResponse, getReconcileOverview } from "../../../../../../lib/production/reconcile";
import { chileDateTime, chileTime } from "../../../../../../lib/production/time";
import {
  exportReconcileAction, grantReconcileAction, importCardManifestAction, reconcileCancelAction, reconcileOverviewAction,
  reconcileReadNfcAction, reconcileScanCardAction, reconcileScanQrAction, reconcileStateAction, releaseQuarantineAction, reportLostCardAction,
} from "../../../reconcile-actions";
import { closeSessionAction, openSessionAction } from "../../../station-actions";
import { btnGhost, btnPrimary, card, field, label } from "../../../ui";
import { realAdapter, type ClientReading } from "../web-nfc";

type Overview = NonNullable<Awaited<ReturnType<typeof getReconcileOverview>>>;
type Session = { sessionId: string; method: "WEB_NFC" | "SIMULATED" };
const READ_TIMEOUT_MS = 30_000;
const rid = () => crypto.randomUUID();
const big = "w-full rounded-2xl px-5 py-5 text-lg font-black disabled:opacity-40 disabled:cursor-not-allowed";
const pad = (n: number) => String(n).padStart(4, "0");
const NFC_HINT = "Apoya la chapita en la parte trasera del teléfono, cerca de la cámara, y no la muevas hasta que el teléfono vibre.";

const RESULT: Record<string, { text: string; cls: string }> = {
  RECONCILED: { text: "CONCILIADA", cls: "bg-emerald-600 text-white" },
  MISMATCH: { text: "NO COINCIDE", cls: "bg-red-600 text-white" },
  BLOCKED: { text: "BLOQUEADO", cls: "bg-red-600 text-white" },
  CANCELLED: { text: "CANCELADO", cls: "bg-slate-600 text-white" },
  INTERRUPTED: { text: "INTERRUMPIDO", cls: "bg-amber-500 text-black" },
};
const resultView = (result: string, reasons: string[]) =>
  reasons.includes("ALREADY_RECONCILED") ? { text: "YA CONCILIADA", cls: "bg-sky-600 text-white" } : RESULT[result] ?? { text: result, cls: "bg-slate-600 text-white" };

/** Instrucción física simple para el operario. */
function whatNow(result: string, reasons: string[]) {
  if (result === "RECONCILED") return "Correcto. Embala JUNTAS esta chapita y esta tarjeta, y deja el paquete en la caja de LISTAS PARA ENVÍO.";
  if (reasons.includes("ALREADY_RECONCILED")) return "Esta chapita ya estaba conciliada. Déjala con su tarjeta en LISTAS PARA ENVÍO.";
  if (reasons.includes("NOT_QC_APPROVED")) return "Esta chapita aún no pasó el control de calidad. Devuélvela a la estación de programación.";
  if (reasons.includes("CARD_LOST_QUARANTINE")) return "NO embales. Esta chapita está en CUARENTENA porque su tarjeta se extravió. Apártala en la caja de REVISIÓN y avisa al supervisor.";
  if (result === "CANCELLED") return "Cancelada. Puedes volver a empezar con la misma chapita.";
  if (result === "MISMATCH") return "NO embales. Aparta la chapita y la tarjeta JUNTAS en la caja de REVISIÓN y avisa al supervisor.";
  return "Aparta esta chapita en la caja de REVISIÓN y avisa al supervisor.";
}

export default function ConciliacionClient({ initial, simulationAllowed }: { initial: Overview; simulationAllowed: boolean }) {
  const batchId = initial.batch.id;
  const storeKey = `p3c.reconcile.${batchId}`;
  const [ov, setOv] = useState(initial);
  const [session, setSession] = useState<Session | null>(null);
  const [step, setStep] = useState<ReconcileResponse | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState("");
  const [simChip, setSimChip] = useState<"right" | "other" | "noUid" | "content" | "unreadable">("right");
  const [simText, setSimText] = useState("");
  const ctrl = useRef<AbortController | null>(null);
  const simulated = session?.method === "SIMULATED";
  const received = ov.batch.status === "RECEIVED";

  const refresh = useCallback(async () => { const r = await reconcileOverviewAction(batchId); if (r.ok && r.overview) setOv(r.overview); }, [batchId]);

  useEffect(() => {
    const saved = localStorage.getItem(storeKey);
    if (!saved) return;
    let s: Session; try { s = JSON.parse(saved); } catch { localStorage.removeItem(storeKey); return; }
    void reconcileStateAction(s.sessionId).then(r => {
      if (!r.ok || !r.state.valid) { localStorage.removeItem(storeKey); return; }
      setSession({ sessionId: s.sessionId, method: r.state.method });
      if (r.state.resumed) setStep(r.state.resumed);
    });
  }, [storeKey]);

  /** requestId estable por acción: si la red falla, reintenta UNA vez con el mismo id (idempotente). */
  async function call<T extends { ok: boolean }>(name: string, fn: (requestId: string) => Promise<T>): Promise<T | null> {
    if (busy) return null;
    setBusy(name); setError(null);
    const id = rid();
    try { try { return await fn(id); } catch { return await fn(id); } }
    catch { setError("Sin conexión con el servidor. Reintenta: la operación es segura de repetir."); return null; }
    finally { setBusy(null); }
  }
  function apply(r: { ok: true; step: ReconcileResponse } | { ok: false; error: string } | null) {
    if (!r) return null;
    if (!r.ok) { setError(r.error); return null; }
    setStep(r.step);
    if (r.step.result) void refresh();
    return r.step;
  }

  async function startSession(method: Session["method"]) {
    const r = await call("session", () => openSessionAction(batchId, method, device.trim() || "Simulación", navigator.userAgent));
    if (!r) return;
    if (!r.ok) { setError(r.error); return; }
    const s = { sessionId: r.sessionId, method: r.method as Session["method"] };
    localStorage.setItem(storeKey, JSON.stringify(s)); setSession(s); setStep(null);
  }
  async function endSession() {
    if (!session) return;
    ctrl.current?.abort(); stopCamera();
    await call("close", () => closeSessionAction(session.sessionId));
    localStorage.removeItem(storeKey); setSession(null); setStep(null); void refresh();
  }

  // ─── Cámara (QR de la chapita y QR de la tarjeta) ─────────────────────────────────────────────────────
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [camFor, setCamFor] = useState<"unit" | "card" | null>(null);
  const stopCamera = () => { streamRef.current?.getTracks().forEach(t => t.stop()); streamRef.current = null; setCamFor(null); };
  async function startCamera(purpose: "unit" | "card") {
    const BD = (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!BD) { setError("Este navegador no puede leer QR con la cámara. Usa Chrome en Android."); return; }
    try {
      const det = new BD({ formats: ["qr_code"] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream; setCamFor(purpose);
      requestAnimationFrame(async () => {
        const v = videoRef.current; if (!v) return;
        v.srcObject = stream; await v.play().catch(() => undefined);
        const loop = async () => {
          if (!streamRef.current) return;
          try { const codes = await det.detect(v); if (codes.length) { stopCamera(); void (purpose === "unit" ? onUnitQr(codes[0].rawValue) : onCardQr(codes[0].rawValue)); return; } } catch { /* siguiente cuadro */ }
          setTimeout(loop, 200);
        };
        void loop();
      });
    } catch (e) {
      stopCamera();
      const policy = (document as Document & { featurePolicy?: { allowsFeature(f: string): boolean } }).featurePolicy;
      setError((e as Error).name === "NotAllowedError" && policy && !policy.allowsFeature("camera")
        ? "La página se abrió sin permiso de cámara. Recárgala (el avance está guardado en el servidor)." : `Cámara no disponible (${(e as Error).name}).`);
    }
  }
  useEffect(() => () => stopCamera(), []);

  async function onUnitQr(text: string) {
    if (!session) return;
    apply(await call("qr", id => reconcileScanQrAction(session.sessionId, text, id)));
  }
  async function onCardQr(text: string) {
    if (!session || !step) return;
    apply(await call("card", id => reconcileScanCardAction(session.sessionId, step.attemptId, id, step.seq, text)));
  }

  // ─── Lectura NFC (sin escribir) ──────────────────────────────────────────────────────────────────────
  async function simRead(): Promise<ClientReading> {
    await new Promise(r => setTimeout(r, 300));
    const url = step?.unit?.expectedUrl ?? "", uid = step?.simExpectedUid ?? "";
    if (simChip === "unreadable") return { ok: false, errorName: "ReadError" };
    if (simChip === "noUid") return { ok: true, uid: "", records: [{ recordType: "url", data: url }] };
    if (simChip === "other") return { ok: true, uid: "04:99:00:00:00:00:99", records: [{ recordType: "url", data: url }] };
    if (simChip === "content") return { ok: true, uid, records: [{ recordType: "url", data: "https://example.com/otro" }] };
    return { ok: true, uid, records: [{ recordType: "url", data: url }] };
  }
  async function readChip() {
    if (!session || !step || busy) return;
    setBusy("nfc");
    let reading: ClientReading;
    if (simulated) reading = await simRead();
    else { ctrl.current = new AbortController(); try { reading = await realAdapter().readOnce(ctrl.current.signal, READ_TIMEOUT_MS); } finally { ctrl.current = null; } }
    setBusy(null);
    apply(await call("nfc", id => reconcileReadNfcAction(session.sessionId, step.attemptId, id, step.seq, reading)));
  }
  async function cancel() {
    ctrl.current?.abort(); stopCamera();
    if (!session || !step || step.result) return;
    setTimeout(async () => { apply(await call("cancel", id => reconcileCancelAction(session.sessionId, step.attemptId, id, step.seq))); }, 50);
  }
  function next() { setStep(null); setError(null); setSimText(""); if (session?.method === "WEB_NFC") void startCamera("unit"); }

  const open = step && !step.result;
  const c = ov.counts; const total = ov.batch.unitCount;
  return <div className="space-y-4">
    {simulated && <div className="rounded-xl border-2 border-dashed border-amber-500 bg-amber-50 p-3 text-sm font-bold text-amber-900">
      MODO SIMULACIÓN — ningún resultado proviene de hardware real y ninguna unidad cambia de estado.</div>}
    {ov.batch.sourceKind !== "COMMERCIAL" && <div className="rounded-xl bg-slate-100 p-2 text-xs font-bold text-slate-700">LABORATORIO · lote no comercial</div>}

    <section className={card}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="font-black">Avance de conciliación</h2><span className="text-sm font-bold">{c.reconciled} de {total} listas para envío</span></div>
      <div className="mt-2 h-3 overflow-hidden rounded-full bg-slate-200"><div className="h-3 bg-violet-600" style={{ width: `${total ? (100 * c.reconciled) / total : 0}%` }} /></div>
      <div data-testid="rc-indicators" className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        {([["Conciliadas", c.reconciled, "bg-violet-100 text-violet-900"], ["Por conciliar", c.pending, "bg-slate-100 text-slate-800"],
          ["Retenidas", ov.held.length, "bg-red-100 text-red-900"], ["Sin control de calidad", c.notApproved, "bg-amber-100 text-amber-900"],
          ["Tarjetas vigentes", ov.cards.active, "bg-emerald-100 text-emerald-900"], ["Anuladas (daño / extravío)", `${ov.cards.damaged} / ${ov.cards.lost}`, "bg-slate-100 text-slate-700"],
          ["Discrepancias reales", ov.metrics.mismatches, "bg-orange-100 text-orange-900"], ["Intentos reales", ov.metrics.attempts, "bg-blue-100 text-blue-900"]] as const)
          .map(([k, v, cls]) => <div key={k} className={`rounded-xl p-2 ${cls}`}><div className="text-[11px] font-bold uppercase">{k}</div><div className="text-2xl font-black">{v}</div></div>)}
      </div>
      {ov.held.length > 0 && <p className="mt-2 text-xs font-bold text-red-800">Retenidas por discrepancia: {ov.held.map(pad).join(", ")}</p>}
      {ov.quarantined.length > 0 && <p data-testid="rc-quarantined" className="mt-2 rounded-lg bg-red-600 p-2 text-xs font-black text-white">EN CUARENTENA (tarjeta extraviada): {ov.quarantined.map(pad).join(", ")} — no embalar</p>}
    </section>

    {!ov.cards.active && <p className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">Primero importa el manifiesto público de tarjetas de este lote (abajo).</p>}
    {!received && <p className="rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900">El lote aún no tiene recepción completa registrada.</p>}

    {received && !session && <section className={card}>
      <h2 className="text-lg font-black">Iniciar conciliación</h2>
      <p className="mt-1 text-sm">Necesitas: la chapita ya aprobada y la tarjeta de activación impresa de esa chapita.</p>
      <label className={`${label} mt-3`}>Nombre de este teléfono (obligatorio)<input className={field} value={device} maxLength={60} onChange={e => setDevice(e.target.value)} placeholder="Ej.: Redmi 13 – mesa 2" /></label>
      <button className={`${big} mt-4 bg-violet-700 text-white`} disabled={!!busy || device.trim().length < 3} onClick={() => startSession("WEB_NFC")}>Iniciar con NFC real</button>
      {simulationAllowed && <button className={`${btnGhost} mt-3 w-full`} disabled={!!busy} onClick={() => startSession("SIMULATED")}>Iniciar sesión SIMULADA (ensayo)</button>}
    </section>}

    {session && <section className={card}>
      {!step && <div className="space-y-3">
        <h2 className="text-lg font-black">1 · Escanea el QR de UNA chapita</h2>
        <p className="text-sm">Toma una chapita aprobada. Apunta la cámara a su QR impreso.</p>
        {!camFor && <button className={`${big} bg-violet-700 text-white`} disabled={!!busy} onClick={() => startCamera("unit")}>Escanear QR de la chapita</button>}
      </div>}

      {step?.unit && <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
        <div className="flex items-baseline justify-between"><span className="text-4xl font-black">#{pad(step.unit.serial)}</span><span className="font-mono text-sm font-bold">{step.unit.skuCode ?? "SIN SKU"}</span></div>
        <div className="mt-1 text-sm">Tarjeta que corresponde: <b>N.º {pad(step.unit.serial)}</b>{step.unit.cardSeq && step.unit.cardSeq > 1 ? ` (reposición ${step.unit.cardSeq})` : ""}</div>
        {step.simulated && <div className="mt-1 text-xs font-bold text-amber-700">Intento SIMULADO</div>}
      </div>}

      {open && step.step === "IDENTIFIED" && <div className="mt-4 space-y-3">
        <h3 className="text-base font-black">2 · Lee el chip de ESA misma chapita</h3>
        <p className="text-sm">{NFC_HINT} Solo se lee: no se escribe nada.</p>
        <button className={`${big} bg-violet-700 text-white`} disabled={!!busy} onClick={readChip}>{busy === "nfc" ? "Acerca el chip…" : "Leer chip"}</button>
      </div>}
      {open && step.step === "NFC_VERIFIED" && <div className="mt-4 space-y-3">
        <p className="rounded-xl bg-emerald-50 p-2 text-sm font-bold text-emerald-900">✓ Chip correcto (es el aprobado para esta chapita).</p>
        <h3 className="text-base font-black">3 · Escanea el QR PEQUEÑO de la tarjeta N.º {pad(step.unit!.serial)}</h3>
        <p className="text-sm">Es el QR que dice «Control de embalaje». No muestres ni escanees el código privado.</p>
        {!camFor && <button className={`${big} bg-violet-700 text-white`} disabled={!!busy} onClick={() => startCamera("card")}>Escanear QR de la tarjeta</button>}
      </div>}
      {open && step.notices.length > 0 && <p className="mt-2 rounded-xl bg-amber-50 p-2 text-sm font-bold text-amber-900">{step.notices.join(" ")} Vuelve a intentarlo.</p>}

      <video ref={videoRef} className={camFor ? "mt-3 w-full rounded-xl" : "hidden"} playsInline muted />
      {camFor && <button className={`${btnGhost} mt-2 w-full`} onClick={stopCamera}>Detener cámara</button>}

      {simulated && (!step || (open && step.step === "NFC_VERIFIED")) && <div className="mt-3 rounded-xl border border-dashed border-amber-500 p-3">
        <label className={label}>SIMULACIÓN · texto del QR {step ? "de la tarjeta" : "de la chapita"}<input data-testid="sim-text" className={field} value={simText} onChange={e => setSimText(e.target.value)} /></label>
        <button className={`${btnGhost} mt-2 w-full`} disabled={!!busy || !simText} onClick={() => { const t = simText; setSimText(""); void (step ? onCardQr(t) : onUnitQr(t)); }}>Simular lectura de QR</button>
      </div>}
      {simulated && open && step.step === "IDENTIFIED" && <div className="mt-3 rounded-xl border border-dashed border-amber-500 p-3">
        <label className={label}>SIMULACIÓN · chip presentado
          <select data-testid="sim-chip" className={field} value={simChip} onChange={e => setSimChip(e.target.value as typeof simChip)}>
            <option value="right">Chip correcto de esta chapita</option><option value="other">Chip de otra chapita</option>
            <option value="content">Chip correcto con otro contenido</option><option value="noUid">Chip sin UID</option><option value="unreadable">Chip ilegible</option>
          </select></label>
      </div>}

      {open && <button className={`${btnGhost} mt-3 w-full border-red-300 text-red-700`} onClick={cancel}>Cancelar</button>}

      {step?.result && <div className="mt-3 space-y-3">
        <div data-testid="rc-result" className={`rounded-2xl p-6 text-center text-3xl font-black ${resultView(step.result, step.reasons).cls}`}>{resultView(step.result, step.reasons).text}{step.simulated ? " (SIMULADO)" : ""}</div>
        <p className="text-base font-bold">{whatNow(step.result, step.reasons)}</p>
        {step.messages.length > 0 && <ul className="list-disc pl-5 text-sm">{step.messages.map(m => <li key={m}>{m}</li>)}</ul>}
        <button className={`${big} bg-violet-700 text-white`} onClick={next}>Siguiente chapita</button>
      </div>}

      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-bold text-red-800">{error}</p>}
      <button className={`${btnGhost} mt-4 w-full`} disabled={!!busy} onClick={endSession}>Terminar sesión</button>
    </section>}

    <Cards ov={ov} onChange={refresh} />
    <History ov={ov} onChange={refresh} />
  </div>;
}

function Cards({ ov, onChange }: { ov: Overview; onChange: () => void }) {
  const [text, setText] = useState<string | null>(null); const [name, setName] = useState(""); const [sha, setSha] = useState("");
  const [reason, setReason] = useState(""); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [destroyed, setDestroyed] = useState(false); const [witness, setWitness] = useState("");
  const replacement = !!text && /"kind"\s*:\s*"REPLACEMENT"/.test(text);
  const lab = !!text && /"keyPurpose"\s*:\s*"LAB"/.test(text);
  async function submit() {
    if (!text) return;
    setBusy(true); setMsg(null);
    const r = await importCardManifestAction(ov.batch.id, text, sha, replacement ? reason : null, replacement && destroyed, replacement ? witness || null : null);
    setBusy(false);
    setMsg(r.ok ? (r.alreadyImported ? "Ese manifiesto ya estaba importado (sin cambios)." : `Importadas ${r.created} tarjeta(s)${r.kind === "REPLACEMENT" ? ": la tarjeta anterior quedó ANULADA" : ""}${r.unreconciled ? "; la unidad debe conciliarse de nuevo con la tarjeta nueva" : ""}.`) : r.error);
    if (r.ok) { setText(null); setName(""); setSha(""); setReason(""); setDestroyed(false); setWitness(""); }
    onChange();
  }
  return <section className={card}>
    <details open={!ov.cards.active}><summary className="cursor-pointer font-black">Solo supervisor · Tarjetas de activación del lote</summary>
      <p className="mt-2 text-xs text-slate-600">Importa el <b>manifiesto PÚBLICO</b> generado fuera de línea por el propietario (contiene solo huellas SHA-256; nunca códigos privados). Para reponer una tarjeta dañada se importa un manifiesto de reposición con motivo: la tarjeta anterior queda anulada y no puede volver a usarse.</p>
      <label className={`${label} mt-2`}>Manifiesto de tarjetas (.json)<input type="file" accept="application/json,.json" className={field}
        onChange={async e => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 2_000_000) { setMsg("Archivo demasiado grande."); return; } setName(f.name); setText(await f.text()); }} /></label>
      {name && <p className="mt-1 text-xs">Archivo: {name}{replacement ? " · REPOSICIÓN POR DAÑO" : ""}{lab ? " · CLAVE DE LABORATORIO" : ""}</p>}
      <label className={`${label} mt-2`}>Huella SHA-256 aprobada (64 caracteres)<input className={`${field} font-mono`} value={sha} onChange={e => setSha(e.target.value.trim())} /></label>
      {replacement && <>
        <label className={`${label} mt-2`}>Motivo de la reposición (obligatorio)<textarea className={field} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <label className="mt-2 flex items-start gap-2 text-sm font-bold"><input type="checkbox" checked={destroyed} onChange={e => setDestroyed(e.target.checked)} />
          Confirmo que la tarjeta DAÑADA fue destruida físicamente (cortada o triturada). Si está extraviada, no uses esta opción: repórtala como extraviada.</label>
        <label className={`${label} mt-2`}>Testigo de la destrucción (opcional)<input className={field} maxLength={120} value={witness} onChange={e => setWitness(e.target.value)} /></label>
      </>}
      <button className={`${btnPrimary} mt-2 w-full`} disabled={busy || !text || sha.length !== 64 || (replacement && (reason.trim().length < 10 || !destroyed))} onClick={submit}>Importar manifiesto de tarjetas</button>
      {ov.imports.length > 0 && <ul className="mt-3 space-y-1 text-xs">{ov.imports.map(i => <li key={i.id}>{chileDateTime(i.importedAt)} · {i.kind === "INITIAL" ? "Inicial" : "Reposición"} · {i.cardCount} tarjeta(s) · <span className="font-mono">{i.manifestSha256.slice(0, 12)}…</span>{i.keyPurpose ? ` · clave ${i.keyPurpose === "LAB" ? "LABORATORIO" : "producción"} ${i.keyId}` : ""}{i.reason ? ` · ${i.reason}` : ""}</li>)}</ul>}
    </details>
    <LostCards ov={ov} onChange={onChange} />
    {msg && <p className="mt-2 text-sm font-bold">{msg}</p>}
  </section>;
}

function LostCards({ ov, onChange }: { ov: Overview; onChange: () => void }) {
  const [serial, setSerial] = useState(""); const [reason, setReason] = useState(""); const [recovered, setRecovered] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  async function lost() {
    const r = await reportLostCardAction(ov.batch.id, Number(serial), reason);
    setMsg(r.ok ? `Tarjeta ${r.cardSeq} de #${pad(Number(serial))} ANULADA por extravío. La chapita queda en CUARENTENA${r.unreconciled ? " y dejó de estar conciliada" : ""}.` : r.error);
    if (r.ok) { setSerial(""); setReason(""); }
    onChange();
  }
  async function release() {
    const r = await releaseQuarantineAction(ov.batch.id, Number(serial), reason, recovered);
    setMsg(r.ok ? `Cuarentena de #${pad(Number(serial))} liberada. Ya se puede importar su tarjeta de reposición.` : r.error);
    if (r.ok) { setSerial(""); setReason(""); setRecovered(false); }
    onChange();
  }
  return <details className="mt-3"><summary className="cursor-pointer text-sm font-bold">Solo supervisor · Tarjeta EXTRAVIADA (cuarentena)</summary>
    <p className="mt-1 text-xs text-slate-600">Una tarjeta extraviada conserva un código privado válido. Se anula y la chapita queda en cuarentena: no se concilia, no recibe tarjeta nueva y no se embala. La cuarentena solo se libera si la tarjeta aparece y se destruye. Mientras está en cuarentena, la chapita tampoco puede activarse.</p>
    <label className={`${label} mt-2`}>Número de fabricación<input className={field} inputMode="numeric" value={serial} onChange={e => setSerial(e.target.value.replace(/\D/g, ""))} /></label>
    <label className={`${label} mt-2`}>Motivo (obligatorio)<textarea className={field} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
    <button className={`${btnGhost} mt-2 w-full border-red-400 text-red-700`} disabled={!serial || reason.trim().length < 10} onClick={lost}>Reportar extravío y poner en cuarentena</button>
    <p className="mt-3 rounded-lg bg-amber-100 p-2 text-xs font-bold text-amber-900">Encontrar y destruir la tarjeta no garantiza que su código privado no haya sido fotografiado. Al liberar, ese código vuelve a activar la chapita. Ante cualquier sospecha de exposición, NO liberes: mantén la cuarentena.</p>
    <label className="mt-3 flex items-start gap-2 text-sm"><input type="checkbox" checked={recovered} onChange={e => setRecovered(e.target.checked)} /> La tarjeta extraviada fue RECUPERADA y DESTRUIDA.</label>
    <button className={`${btnGhost} mt-2 w-full`} disabled={!serial || reason.trim().length < 10 || !recovered} onClick={release}>Liberar cuarentena</button>
    {ov.quarantines.length > 0 && <ul className="mt-2 text-xs">{ov.quarantines.map(q => <li key={q.id}>#{pad(q.serial)} · tarjeta {q.cardSeq} · {q.releasedAt ? `liberada ${chileDateTime(q.releasedAt)}` : "EN CUARENTENA"} · {q.reason}</li>)}</ul>}
    {msg && <p className="mt-2 text-sm font-bold">{msg}</p>}
  </details>;
}

function History({ ov, onChange }: { ov: Overview; onChange: () => void }) {
  const [serial, setSerial] = useState(""); const [reason, setReason] = useState(""); const [msg, setMsg] = useState<string | null>(null);
  async function grant() {
    const r = await grantReconcileAction(ov.batch.id, Number(serial), reason);
    setMsg(r.ok ? `Nueva conciliación autorizada para #${pad(Number(serial))} (un solo uso, vence ${chileDateTime(r.expiresAt)}, hora de Chile).` : r.error);
    if (r.ok) { setSerial(""); setReason(""); }
    onChange();
  }
  async function exportCsv() {
    const r = await exportReconcileAction(ov.batch.id);
    if (!r.ok) { setMsg(r.error); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" })); a.download = r.filename; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return <section className={card}>
    <div className="flex items-center justify-between"><h2 className="font-black">Historial de conciliación</h2><button className={btnGhost} onClick={exportCsv}>Exportar CSV</button></div>
    <div data-testid="rc-history" className="mt-2 max-h-80 overflow-auto">
      <table className="w-full table-fixed text-xs"><thead><tr className="text-left text-slate-500"><th className="w-24">Hora (Chile)</th><th className="w-14">N.º</th><th>Resultado</th></tr></thead>
        <tbody>{ov.recent.map(a => <tr key={a.id} className="border-t border-slate-100 align-top">
          <td>{chileTime(a.startedAt)}</td><td>{a.serial ? pad(a.serial) : "—"}</td>
          <td className="break-words"><b>{a.result ? resultView(a.result, a.reasons).text : "EN CURSO"}</b>{a.simulated ? " (SIMULADO)" : ""}{a.withGrant ? " · con autorización" : ""}{a.messages.length ? ` · ${a.messages.join(" ")}` : ""}</td>
        </tr>)}</tbody></table>
    </div>
    <details className="mt-3"><summary className="cursor-pointer text-sm font-bold">Solo supervisor · Autorizar nueva conciliación</summary>
      <p className="mt-1 text-xs text-slate-600">Solo para chapitas retenidas por una discrepancia, después de revisar físicamente chapita y tarjeta. Un solo uso, con vencimiento.</p>
      <label className={`${label} mt-2`}>Número de fabricación<input className={field} inputMode="numeric" value={serial} onChange={e => setSerial(e.target.value.replace(/\D/g, ""))} /></label>
      <label className={`${label} mt-2`}>Motivo (obligatorio)<textarea className={field} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <button className={`${btnPrimary} mt-2 w-full`} disabled={!serial || reason.trim().length < 10} onClick={grant}>Autorizar</button>
      {ov.grants.length > 0 && <ul className="mt-2 text-xs">{ov.grants.map(g => <li key={g.id}>#{pad(g.serial)} · {g.used ? "usada" : "pendiente"} · vence {chileDateTime(g.expiresAt)} · {g.reason}</li>)}</ul>}
    </details>
    {msg && <p className="mt-2 text-sm font-bold">{msg}</p>}
  </section>;
}
