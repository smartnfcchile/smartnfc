"use client";

// E1.1 · Retiro seguro de un lote completo (solo Superadmin). Primero muestra una vista previa sin cambios; el retiro
// exige escribir la referencia EXACTA del lote, la cantidad EXACTA de chapitas y un motivo. Todo o nada.
import { useEffect, useState } from "react";
import { AlertTriangle, X } from "lucide-react";
import type { BatchRetireCheck } from "../../../lib/pet/inventory";
import { previewBatchRetireAction, retireBatchAction } from "./actions";

const field = "w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-950 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white";
const btn = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const STATUS_TEXT = { UNASSIGNED: "Sin asignar", ACTIVE: "Activas", SUSPENDED: "Pausadas", REPLACED: "Reemplazadas", RETIRED: "Retiradas" } as const;

export default function RetirarLoteDialog({ batchId, onClose, onDone }: { batchId: string; onClose: () => void; onDone: (text: string) => void }) {
  const [check, setCheck] = useState<BatchRetireCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ref, setRef] = useState(""); const [count, setCount] = useState(""); const [reason, setReason] = useState(""); const [understood, setUnderstood] = useState(false); const [partialOk, setPartialOk] = useState(false);
  useEffect(() => {
    let live = true;
    void previewBatchRetireAction(batchId).then(r => { if (!live) return; if (r.ok) setCheck(r.check); else setError(r.error); }).catch(() => live && setError("No se pudo cargar la vista previa."));
    return () => { live = false; };
  }, [batchId]);
  const blocked = !check || check.blockers.length > 0 || check.alreadyRetired;
  const ready = !blocked && ref.trim().toUpperCase() === check!.ref && Number(count) === check!.total && reason.trim().length >= 5 && understood && (!check!.partial || partialOk);
  const submit = async () => {
    if (!check || !ready) return;
    setBusy(true); setError(null);
    try {
      const r = await retireBatchAction({ batchId, confirmRef: ref, confirmCount: Number(count), reason, confirmPartial: check.partial && partialOk });
      if (!r.ok) { setError(r.error); return; }
      onDone(r.result.alreadyRetired ? `El lote ${r.result.ref} ya estaba retirado: no hubo cambios.` : `Lote ${r.result.ref} retirado: ${r.result.retired} chapitas en estado Retirada y sus códigos privados anulados.`);
    } catch { setError("No se pudo completar la operación."); } finally { setBusy(false); }
  };
  return <div role="dialog" aria-modal="true" aria-label="Retirar lote completo" className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/50 p-4">
    <div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl dark:bg-slate-900">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-lg font-black text-slate-950 dark:text-white">Retirar lote completo</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="text-slate-500"><X size={18} aria-hidden /></button>
      </div>
      {!check && !error && <p className="mt-3 text-sm text-slate-500">Cargando vista previa…</p>}
      {check && <>
        <p className="mt-2 font-mono text-sm font-bold">{check.ref}</p>
        <p className="text-sm text-slate-600 dark:text-slate-400">{check.label} · {check.kind === "COMMERCIAL" ? "Comercial" : "Laboratorio"} · {check.total} chapitas</p>
        <ul className="mt-3 grid grid-cols-2 gap-1 text-sm">
          {(Object.keys(STATUS_TEXT) as (keyof typeof STATUS_TEXT)[]).map(s => <li key={s}>{STATUS_TEXT[s]}: <b>{check.byStatus[s]}</b></li>)}
          <li>Registros en curso: <b>{check.pendingSignups}</b></li><li>Registrado en Core: <b>{check.inCore ? "sí" : "no"}</b></li>
        </ul>
        {check.alreadyRetired && <p className="mt-3 rounded-xl bg-slate-100 p-3 text-sm font-bold dark:bg-slate-800">Este lote ya está completamente retirado. No hay nada que hacer.</p>}
        {check.blockers.length > 0 && <div className="mt-3 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200">
          <p className="font-bold">No se puede retirar este lote:</p><ul className="mt-1 list-disc pl-5">{check.blockers.map(b => <li key={b}>{b}</li>)}</ul></div>}
        {!blocked && <>
          <div className="mt-3 flex gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200">
            <AlertTriangle size={18} className="shrink-0" aria-hidden />
            <p><b>Es definitivo.</b> Las {check.toRetire} chapitas sin asignar pasan a <b>Retirada</b>: sus códigos privados dejan de activar para siempre y sus códigos públicos no se reutilizan. Se conserva todo el historial. Si alguna chapita se activa antes de confirmar, no se retira ninguna.</p>
          </div>
          <label className="mt-3 block text-xs font-bold text-slate-600 dark:text-slate-300">Escribe la referencia del lote<input className={`${field} mt-1 font-mono`} value={ref} onChange={e => setRef(e.target.value)} placeholder={check.ref} autoComplete="off" /></label>
          <label className="mt-2 block text-xs font-bold text-slate-600 dark:text-slate-300">Escribe la cantidad total de chapitas del lote<input className={`${field} mt-1`} inputMode="numeric" value={count} onChange={e => setCount(e.target.value.replace(/\D/g, ""))} /></label>
          <label className="mt-2 block text-xs font-bold text-slate-600 dark:text-slate-300">Motivo (obligatorio)<textarea className={`${field} mt-1`} maxLength={200} value={reason} onChange={e => setReason(e.target.value)} /></label>
          {check.partial && <label className="mt-2 flex items-start gap-2 text-sm font-bold text-amber-800 dark:text-amber-300"><input type="checkbox" checked={partialOk} onChange={e => setPartialOk(e.target.checked)} /> Este lote ya tiene {check.byStatus.RETIRED} chapita(s) retirada(s). Autorizo expresamente retirar las {check.toRetire} restantes.</label>}
          <label className="mt-2 flex items-start gap-2 text-sm"><input type="checkbox" checked={understood} onChange={e => setUnderstood(e.target.checked)} /> Entiendo que el retiro es definitivo y no se puede deshacer.</label>
          <button type="button" disabled={!ready || busy} onClick={submit} className={`${btn} mt-3 w-full bg-red-600 text-white`}>{busy ? "Retirando…" : `Retirar las ${check.toRetire} chapitas`}</button>
        </>}
      </>}
      {error && <p role="alert" className="mt-3 text-sm font-bold text-red-700 dark:text-red-400">{error}</p>}
    </div>
  </div>;
}
