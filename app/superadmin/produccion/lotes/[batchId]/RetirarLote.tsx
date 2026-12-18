"use client";

// SmartNFC Core · E1.9 — retiro definitivo de un lote (solo Superadmin). Vista previa sin cambios; exige referencia y cantidad
// exactas, causa, motivo y, si hay constancia de piezas, qué se hizo con ellas. Los códigos privados nunca se regeneran.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { RETIRE_CAUSES, RETIRE_TEXT_MAX, RETIRE_TEXT_MIN, type CoreRetirePreview, type RetireCause } from "../../../../../lib/production/retire-rules";
import { previewRetireCoreBatchAction, retireCoreBatchAction } from "../../batch-actions";
import { btn, btnGhost, card, field, label } from "../../ui";

const check = "flex items-start gap-2 text-sm text-slate-800 dark:text-slate-200";
const listBox = "mt-3 rounded-xl border p-3 text-sm";

export default function RetirarLote({ batchId }: { batchId: string }) {
  const router = useRouter();
  const [p, setP] = useState<CoreRetirePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; issues: string[] } | null>(null);
  const [ref, setRef] = useState(""); const [count, setCount] = useState(""); const [cause, setCause] = useState<RetireCause | "">("");
  const [reason, setReason] = useState(""); const [pieces, setPieces] = useState("");
  const [ok, setOk] = useState({ searched: false, notExposed: false, noneDelivered: false, confirmPartial: false, understood: false });
  const long = (s: string) => s.trim().length >= RETIRE_TEXT_MIN;
  const ready = !!p && !p.blockers.length && !p.alreadyRetired && ref.trim().toUpperCase() === p.ref && Number(count) === p.total && !!cause && long(reason) && ok.understood
    && (cause !== "PRIVATE_FILE_LOST" || (ok.searched && ok.notExposed)) && (!p.needsPieces || long(pieces)) && (!p.physical.reconciledUnits || ok.noneDelivered) && (!p.previouslyRetired || ok.confirmPartial);
  const tick = (k: keyof typeof ok, text: string) => <label className={check}><input type="checkbox" className="mt-1" checked={ok[k]} onChange={e => setOk({ ...ok, [k]: e.target.checked })} /><span>{text}</span></label>;

  async function open() {
    setBusy(true); setError(null);
    try { const r = await previewRetireCoreBatchAction(batchId); if (r.ok) setP(r.preview); else setError({ text: r.error, issues: [] }); }
    catch { setError({ text: "No se pudo cargar la vista previa.", issues: [] }); } finally { setBusy(false); }
  }
  async function submit() {
    if (!ready || !cause) return;
    setBusy(true); setError(null);
    try {
      const r = await retireCoreBatchAction({ batchId, confirmRef: ref, confirmCount: Number(count), cause, reason, pieces, ...ok });
      if (r.ok) { setP(null); router.refresh(); } else setError({ text: r.error, issues: r.issues ?? [] });
    } catch { setError({ text: "No se pudo confirmar el resultado. Recarga la página y revisa si el lote aparece como retirado antes de repetir.", issues: [] }); } finally { setBusy(false); }
  }

  return <section className={card} aria-label="Retirar el lote">
    <h2 className="text-lg font-black text-slate-950 dark:text-white">Retirar el lote</h2>
    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Para un lote que ya no puede usarse, por ejemplo porque se perdió su archivo privado antes de imprimir las tarjetas. Los códigos privados no se regeneran: se retira este lote y se crea otro.</p>
    {!p && <button type="button" onClick={open} disabled={busy} className={`${btnGhost} mt-3`}>{busy ? "Cargando…" : "Revisar el retiro…"}</button>}
    {p && <div className="mt-3 max-w-2xl">
      <p className="text-sm"><b className="font-mono">{p.ref}</b> · {p.total} unidades, {p.toRetire} por retirar{p.previouslyRetired ? `, ${p.previouslyRetired} ya retiradas` : ""}</p>
      <ul className="mt-2 list-disc pl-5 text-sm text-slate-700 dark:text-slate-300">
        <li>Órdenes entregadas a un proveedor: {p.physical.handedOffOrders.length ? p.physical.handedOffOrders.join(", ") : "ninguna"}</li>
        <li>Piezas recibidas: {p.physical.receivedPieces} · programadas o revisadas: {p.physical.advancedUnits} · conciliadas: {p.physical.reconciledUnits}</li>
        <li>Tarjetas registradas: {p.physical.activeCards}</li>
      </ul>
      {p.blockers.length > 0 && <div role="alert" className={`${listBox} border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200`}>
        <p className="font-bold">Todavía no se puede retirar</p><ul className="mt-1 list-disc pl-5">{p.blockers.map(b => <li key={b}>{b}</li>)}</ul></div>}
      {p.warnings.length > 0 && <div className={`${listBox} border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100`}>
        <p className="font-bold">Antes de continuar</p><ul className="mt-1 list-disc pl-5">{p.warnings.map(b => <li key={b}>{b}</li>)}</ul></div>}
      {!p.blockers.length && !p.alreadyRetired && <div className="mt-4 space-y-3">
        <label className={label}>Causa<select className={field} value={cause} onChange={e => setCause(e.target.value as RetireCause | "")}>
          <option value="">Elige…</option>{Object.entries(RETIRE_CAUSES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className={label}>Motivo ({RETIRE_TEXT_MIN} a {RETIRE_TEXT_MAX} caracteres)<textarea className={field} rows={2} maxLength={RETIRE_TEXT_MAX} value={reason} onChange={e => setReason(e.target.value)} /></label>
        {p.needsPieces && <label className={label}>Qué se hizo con las piezas y las tarjetas<textarea className={field} rows={2} maxLength={RETIRE_TEXT_MAX} value={pieces} onChange={e => setPieces(e.target.value)} placeholder="Ej.: 50 chapitas contadas y destruidas; sin tarjetas impresas" /></label>}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className={label}>Escribe la referencia del lote<input className={`${field} font-mono`} value={ref} onChange={e => setRef(e.target.value)} autoComplete="off" /></label>
          <label className={label}>Escribe la cantidad total de unidades<input className={field} inputMode="numeric" value={count} onChange={e => setCount(e.target.value.replace(/\D/g, ""))} /></label>
        </div>
        {cause === "PRIVATE_FILE_LOST" && tick("searched", "Busqué el archivo privado en todos los equipos, copias y respaldos, y no apareció.")}
        {cause === "PRIVATE_FILE_LOST" && tick("notExposed", "Nadie ajeno pudo ver ni copiar el archivo. Si se perdió un equipo o pendrive, se envió por error o tengo dudas, debo elegir «expuesto».")}
        {cause === "PRIVATE_FILE_EXPOSED" && <p role="note" className={`${listBox} border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950 dark:text-red-200`}><b>Detén el despacho de este lote ahora.</b> Quien tenga el archivo puede activar chapitas ajenas, también las que ya tienen tarjeta impresa. Destruye esas tarjetas.</p>}
        {p.physical.reconciledUnits > 0 && tick("noneDelivered", "Ninguna unidad de este lote se vendió ni se entregó a un cliente.")}
        {p.previouslyRetired > 0 && tick("confirmPartial", `Autorizo retirar también las ${p.toRetire} unidades restantes.`)}
        {tick("understood", "Entiendo que es definitivo: estas chapitas no podrán activarse nunca, aunque el archivo aparezca después.")}
        <button type="button" disabled={!ready || busy} onClick={submit} className={`${btn} bg-red-600 text-white hover:bg-red-500`}>{busy ? "Retirando…" : `Retirar las ${p.toRetire} unidades`}</button>
      </div>}
      <button type="button" onClick={() => { setP(null); setError(null); }} disabled={busy} className={`${btnGhost} mt-3`}>Cerrar sin cambios</button>
    </div>}
    {error && <div role="alert" className="mt-3 text-sm font-bold text-red-700 dark:text-red-400"><p>{error.text}</p>{error.issues.length > 0 && <ul className="mt-1 list-disc pl-5">{error.issues.map(i => <li key={i}>{i}</li>)}</ul>}</div>}
  </section>;
}
