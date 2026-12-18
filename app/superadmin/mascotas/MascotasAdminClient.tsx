"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, Copy, Download, KeyRound, Lock, PawPrint, Plus, QrCode, Search, Unlock, X } from "lucide-react";
import type { getPetAdminStats, listBatches, listPetAudit, searchTags } from "../../../lib/pet/inventory";
import RetirarLoteDialog from "./RetirarLoteDialog";
import { createBatch, downloadTagQr, exportBatch, findTags, refreshOverview, reissueBatch, retireTag, unlockLockedTag } from "./actions";

type Stats = Awaited<ReturnType<typeof getPetAdminStats>>;
type Batch = Awaited<ReturnType<typeof listBatches>>[number];
type Tags = Awaited<ReturnType<typeof searchTags>>;
type Audit = Awaited<ReturnType<typeof listPetAudit>>;
type Status = Tags["rows"][number]["status"];

const card = "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900";
const field = "w-full rounded-xl border border-slate-300 bg-slate-50 px-4 py-2.5 text-sm text-slate-950 outline-none focus:border-blue-500 dark:border-slate-700 dark:bg-slate-950 dark:text-white";
const btn = "inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-bold disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const statusLabel: Record<Status, { text: string; cls: string }> = {
  UNASSIGNED: { text: "Sin asignar", cls: "bg-slate-500/10 text-slate-600 dark:text-slate-300" },
  ACTIVE: { text: "Activa", cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  SUSPENDED: { text: "Pausada", cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
  REPLACED: { text: "Reemplazada", cls: "bg-blue-500/10 text-blue-700 dark:text-blue-400" },
  RETIRED: { text: "Retirada", cls: "bg-red-500/10 text-red-600 dark:text-red-400" },
};
const date = (iso: string | null) => iso ? new Date(iso).toLocaleDateString("es-CL", { day: "2-digit", month: "short", year: "numeric", timeZone: "America/Santiago" }) : "—";

function saveFile(filename: string, content: string, type: string) {
  const url = content.startsWith("data:") ? content : URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  if (!content.startsWith("data:")) setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function MascotasAdminClient({ initial, origin, labOrigin, commercialAllowed }: { initial: { stats: Stats; batches: Batch[]; tags: Tags; audit: Audit }; origin: string; labOrigin?: string | null; commercialAllowed: boolean }) {
  const [stats, setStats] = useState(initial.stats);
  const [batches, setBatches] = useState(initial.batches);
  const [audit, setAudit] = useState(initial.audit);
  const [tags, setTags] = useState(initial.tags);
  const [filters, setFilters] = useState({ q: "", status: "" as Status | "", batchId: "", locked: false });
  const defaultKind: "LAB" | "COMMERCIAL" = commercialAllowed ? "COMMERCIAL" : "LAB";
  const [newBatch, setNewBatch] = useState({ label: "", quantity: 10, kind: defaultKind });
  const [created, setCreated] = useState<{ ref: string; quantity: number } | null>(null);
  const [action, setAction] = useState<null | { kind: "retire" | "unlock" | "reissue"; tagId: string; code: string; count?: number }>(null);
  // Archivo privado pendiente: vive solo en la memoria de esta página hasta que el operador confirma que lo guardó.
  const [pending, setPending] = useState<null | { ref: string; filename: string; csv: string; count: number; reissue: boolean }>(null);
  const [savedOk, setSavedOk] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending]);
  const deliver = (p: { ref: string; filename: string; privateCsv: string; count: number }, reissue: boolean) => {
    setPending({ ref: p.ref, filename: p.filename, csv: p.privateCsv, count: p.count, reissue }); setSavedOk(false);
    saveFile(p.filename, p.privateCsv, "text/csv;charset=utf-8");
  };
  const [reason, setReason] = useState("");
  const [retiring, setRetiring] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async <T,>(p: Promise<({ ok: true } & T) | { ok: false; error: string }>, done: (r: T) => void) => {
    setBusy(true); setMsg(null);
    try { const r = await p; if (r.ok) done(r); else setMsg({ text: r.error, error: true }); }
    catch { setMsg({ text: "No se pudo completar la operación.", error: true }); } finally { setBusy(false); }
  };
  // Enlace que se graba en la chapita NFC (igual al de la exportación CSV). En producción, las chapitas LAB no tienen enlace.
  const nfcUrl = (t: Tags["rows"][number]) => {
    const o = t.batch?.kind === "COMMERCIAL" ? origin : labOrigin ?? (commercialAllowed ? null : origin);
    return o ? `${o}/pet/${t.publicCode}?s=nfc` : null;
  };
  const reload = async (page = 1, f = filters) => {
    const [o, t] = await Promise.all([refreshOverview(), findTags({ ...f, page })]);
    if (o.ok) { setStats(o.stats); setBatches(o.batches); setAudit(o.audit); }
    if (t.ok) setTags(t);
  };

  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-black text-slate-950 dark:text-white"><PawPrint className="text-amber-600" aria-hidden /> SmartNFC Pet</h1>
        <p className="mt-1 text-sm text-slate-500">Inventario de chapitas, lotes de fabricación y estado de activación.</p>
      </div>
      {!commercialAllowed && <span className="rounded-full border border-red-500/30 bg-red-500/10 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-red-600">Laboratorio · exportaciones no válidas para comercialización</span>}
    </div>

    {msg && <p role={msg.error ? "alert" : "status"} className={`rounded-xl p-3 text-sm font-semibold ${msg.error ? "bg-red-500/10 text-red-700 dark:text-red-400" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"}`}>{msg.text}</p>}

    <section aria-label="Estadísticas" className="grid grid-cols-2 gap-3 md:grid-cols-4">
      <Stat label="Mascotas" value={stats.pets} hint={`${stats.lostPets} extraviadas`} />
      <Stat label="Tutores" value={stats.tutors} hint="Cuentas personales con mascotas" />
      <Stat label="Chapitas activas" value={stats.tags.ACTIVE} hint={`${stats.tags.SUSPENDED} pausadas`} />
      <Stat label="Lecturas 30 días" value={stats.reads30} hint={`${stats.batches} lotes`} />
    </section>
    <section className={card} aria-label="Chapitas por estado">
      <h2 className="text-sm font-black uppercase tracking-wider text-slate-500">Chapitas por estado</h2>
      <div className="mt-3 flex flex-wrap gap-2">
        {(Object.keys(statusLabel) as Status[]).map(s => <span key={s} className={`rounded-full px-3 py-1.5 text-xs font-bold ${statusLabel[s].cls}`}>{statusLabel[s].text}: {stats.tags[s]}</span>)}
        <span className="rounded-full bg-red-500/10 px-3 py-1.5 text-xs font-bold text-red-600"><Lock size={12} className="mr-1 inline" aria-hidden />En enfriamiento: {stats.lockedTags}</span>
      </div>
    </section>

    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <section className={card}>
        <h2 className="flex items-center gap-2 text-lg font-black text-slate-950 dark:text-white"><Plus size={18} aria-hidden /> Nuevo lote</h2>
        <form className="mt-4 grid gap-3" onSubmit={e => { e.preventDefault(); void run(createBatch(newBatch), r => {
          deliver(r, false);
          setCreated({ ref: r.ref, quantity: newBatch.quantity }); setNewBatch({ label: "", quantity: 10, kind: defaultKind });
          setMsg({ text: `Lote ${r.ref} generado. Se inició la descarga del archivo de códigos privados: confirma que lo guardaste.` }); void reload();
        }); }}>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Identificación comercial
            <input className={`mt-1 ${field}`} value={newBatch.label} onChange={e => setNewBatch({ ...newBatch, label: e.target.value })} placeholder="Ej.: Piloto acero 25 mm · Proveedor X" maxLength={80} required /></label>
          <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Cantidad (1 a 1000)
            <input className={`mt-1 ${field}`} type="number" min={1} max={1000} value={newBatch.quantity} onChange={e => setNewBatch({ ...newBatch, quantity: Number(e.target.value) })} required /></label>
          {commercialAllowed
            ? <label className="text-xs font-bold text-slate-600 dark:text-slate-300">Tipo de lote
              <select className={`mt-1 ${field}`} value={newBatch.kind} onChange={e => setNewBatch({ ...newBatch, kind: e.target.value as "LAB" | "COMMERCIAL" })}>
                <option value="COMMERCIAL">Comercial (PET-COM)</option><option value="LAB">Laboratorio (PET-LAB, no comercializable)</option></select></label>
            : <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Tipo de lote: <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-red-600">Laboratorio · PET-LAB</span> <span className="font-normal text-slate-500">(los lotes comerciales solo se generan en producción)</span></p>}
          <p className="rounded-xl bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300"><AlertTriangle size={14} className="mr-1 inline" aria-hidden />
            Los códigos privados se entregan <b>una sola vez</b> al generar el lote y no pueden recuperarse. Si el archivo se pierde, puedes reemitir los códigos de las chapitas sin activar (invalida los anteriores). Los QR apuntan a {origin}/pet/…{labOrigin ? <> (lotes LAB: {labOrigin}/pet/…)</> : null} y nunca contienen el código privado.</p>
          <button type="submit" disabled={busy} className={`${btn} bg-blue-600 text-white`}>Generar lote</button>
        </form>
        {created && <p className="mt-3 text-xs text-slate-500">Último lote: <b>{created.ref}</b> ({created.quantity} chapitas). El archivo privado ya no se puede volver a descargar.</p>}
      </section>

      <section className={`${card} min-w-0`}>
        <h2 className="text-lg font-black text-slate-950 dark:text-white">Lotes de fabricación</h2>
        <div className="mt-3 max-h-[30rem] overflow-auto">
          <table className="w-full min-w-[34rem] text-left text-sm">
            <thead className="sticky top-0 bg-white text-[11px] uppercase tracking-wider text-slate-500 dark:bg-slate-900"><tr><th className="py-2 pr-3">Referencia</th><th className="pr-3">Identificación</th><th className="pr-3">Total</th><th className="pr-3">Activadas</th><th className="pr-3">Disponibles</th><th className="pr-3">Fecha</th><th></th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {batches.length === 0 && <tr><td colSpan={7} className="py-4 text-slate-500">Sin lotes.</td></tr>}
              {batches.map(b => <tr key={b.id}>
                <td className="whitespace-nowrap py-2 pr-3 font-mono text-xs font-bold">{b.ref}</td><td className="max-w-[12rem] truncate pr-3">{b.label}</td>
                <td className="pr-3">{b.quantity}</td><td className="pr-3">{b.active}</td><td className="pr-3">{b.unassigned}</td><td className="whitespace-nowrap pr-3 text-xs text-slate-500">{date(b.createdAt)}</td>
                <td className="whitespace-nowrap py-2 text-right">
                  <button type="button" disabled={busy} title="Consulta interna de códigos públicos. Los archivos de fabricación se descargan desde una orden" onClick={() => void run(exportBatch(b.id), r => saveFile(r.filename, r.csv, "text/csv;charset=utf-8"))}
                    className={`${btn} min-h-9 border border-slate-300 px-3 text-xs dark:border-slate-700`}><Download size={14} aria-hidden /> CSV público</button>
                  <button type="button" onClick={() => { const f = { ...filters, batchId: b.id }; setFilters(f); void run(findTags({ ...f, page: 1 }), r => setTags(r)); }}
                    className={`${btn} ml-1 min-h-9 px-2 text-xs text-blue-600`}>Ver chapitas</button>
                  {b.kind === "LAB" && b.unassigned > 0 && <button type="button" title="Generar nuevos códigos privados para las chapitas sin activar" onClick={() => { setAction({ kind: "reissue", tagId: b.id, code: b.ref, count: b.unassigned }); setReason(""); }}
                    className={`${btn} ml-1 min-h-9 px-2 text-xs text-amber-700 dark:text-amber-400`}><KeyRound size={14} aria-hidden /> Reemitir privados</button>}
                  {b.unassigned > 0 && <button type="button" title="Retiro definitivo de todas las chapitas sin asignar del lote" onClick={() => setRetiring(b.id)}
                    className={`${btn} ml-1 min-h-9 px-2 text-xs text-red-600 dark:text-red-400`}>Retirar lote</button>}
                </td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </section>
    </div>

    <section className={`${card} min-w-0`}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">Chapitas</h2>
      <form className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_10rem_14rem_auto_auto]" onSubmit={e => { e.preventDefault(); void run(findTags({ ...filters, page: 1 }), r => setTags(r)); }}>
        <label className="relative"><span className="sr-only">Buscar por código público</span><Search size={16} className="absolute left-3 top-3 text-slate-400" aria-hidden />
          <input className={`${field} pl-9 font-mono uppercase`} value={filters.q} onChange={e => setFilters({ ...filters, q: e.target.value })} placeholder="Código público" /></label>
        <label><span className="sr-only">Estado</span><select className={field} value={filters.status} onChange={e => setFilters({ ...filters, status: e.target.value as Status | "" })}>
          <option value="">Todos los estados</option>{(Object.keys(statusLabel) as Status[]).map(s => <option key={s} value={s}>{statusLabel[s].text}</option>)}</select></label>
        <label><span className="sr-only">Lote</span><select className={field} value={filters.batchId} onChange={e => setFilters({ ...filters, batchId: e.target.value })}>
          <option value="">Todos los lotes</option>{batches.map(b => <option key={b.id} value={b.id}>{b.ref}</option>)}</select></label>
        <label className="flex min-h-10 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="size-4 accent-blue-600" checked={filters.locked} onChange={e => setFilters({ ...filters, locked: e.target.checked })} /> En enfriamiento</label>
        <button type="submit" disabled={busy} className={`${btn} bg-slate-900 text-white dark:bg-white dark:text-slate-900`}>Filtrar</button>
      </form>

      <ul className="mt-4 divide-y divide-slate-100 dark:divide-slate-800" aria-label="Resultados">
        {tags.rows.length === 0 && <li className="py-4 text-sm text-slate-500">Sin resultados.</li>}
        {tags.rows.map(t => <li key={t.id} className="flex flex-col gap-2 py-3 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2"><span className="break-all font-mono text-sm font-bold">{t.publicCode}</span>
              <span className={`rounded-full px-2 py-0.5 text-[10px] font-black uppercase ${statusLabel[t.status].cls}`}>{statusLabel[t.status].text}</span>
              {t.locked && <span className="rounded-full bg-red-500/10 px-2 py-0.5 text-[10px] font-black uppercase text-red-600">En enfriamiento hasta {new Date(t.lockedUntil!).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit", timeZone: "America/Santiago" })}</span>}</p>
            <p className="mt-0.5 text-xs text-slate-500">{t.batch ? `${t.batch.ref} · ${t.batch.label}` : "Sin lote"} · {t.activatedAt ? `Activada el ${date(t.activatedAt)}${t.petName ? ` · ${t.petName}` : ""}` : "Sin activar"}{!t.locked && t.status === "UNASSIGNED" && t.failedClaims ? ` · ${t.failedClaims} intentos fallidos` : ""}</p>
          </div>
          <div className="flex flex-wrap gap-1">
            <button type="button" disabled={busy} onClick={() => void run(downloadTagQr(t.id), r => saveFile(r.filename, r.dataUrl, "image/png"))} className={`${btn} min-h-9 border border-slate-300 px-3 text-xs dark:border-slate-700`}><QrCode size={14} aria-hidden /> QR PNG</button>
            {nfcUrl(t) && <button type="button" title={nfcUrl(t)!} onClick={() => navigator.clipboard.writeText(nfcUrl(t)!).then(() => setMsg({ text: `Enlace NFC de ${t.publicCode} copiado.` }), () => setMsg({ text: "No se pudo copiar el enlace.", error: true }))}
              className={`${btn} min-h-9 border border-slate-300 px-3 text-xs dark:border-slate-700`}><Copy size={14} aria-hidden /> Copiar enlace NFC</button>}
            {t.locked && <button type="button" onClick={() => { setAction({ kind: "unlock", tagId: t.id, code: t.publicCode }); setReason(""); }} className={`${btn} min-h-9 border border-blue-500/40 px-3 text-xs text-blue-600`}><Unlock size={14} aria-hidden /> Desbloquear</button>}
            {t.status === "UNASSIGNED" && <button type="button" onClick={() => { setAction({ kind: "retire", tagId: t.id, code: t.publicCode }); setReason(""); }} className={`${btn} min-h-9 border border-red-500/40 px-3 text-xs text-red-600`}>Retirar</button>}
          </div>
        </li>)}
      </ul>
      <div className="mt-3 flex items-center justify-between text-xs text-slate-500">
        <span>{tags.total} chapitas · página {tags.page} de {Math.max(1, Math.ceil(tags.total / tags.pageSize))}</span>
        <span className="flex gap-1">
          <button type="button" disabled={busy || tags.page <= 1} onClick={() => void run(findTags({ ...filters, page: tags.page - 1 }), r => setTags(r))} className={`${btn} min-h-9 border border-slate-300 px-3 text-xs dark:border-slate-700`}>Anterior</button>
          <button type="button" disabled={busy || tags.page * tags.pageSize >= tags.total} onClick={() => void run(findTags({ ...filters, page: tags.page + 1 }), r => setTags(r))} className={`${btn} min-h-9 border border-slate-300 px-3 text-xs dark:border-slate-700`}>Siguiente</button>
        </span>
      </div>
    </section>

    <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">Auditoría reciente</h2>
      <ul className="mt-3 space-y-2 text-sm">
        {audit.length === 0 && <li className="text-slate-500">Sin registros.</li>}
        {audit.map(a => <li key={a.id} className="flex flex-col gap-0.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-950 sm:flex-row sm:justify-between">
          <span><b className="font-mono text-xs">{a.action}</b> <span className="text-slate-600 dark:text-slate-300">{a.detail}</span></span>
          <span className="text-xs text-slate-500">{a.actor} · {new Date(a.createdAt).toLocaleString("es-CL", { timeZone: "America/Santiago" })}</span>
        </li>)}
      </ul>
    </section>

    {action && <div role="dialog" aria-modal="true" aria-label={ACTION_TEXT[action.kind].title} className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
      <form className={`${card} w-full max-w-md`} onSubmit={e => { e.preventDefault();
        if (action.kind === "reissue") { void run(reissueBatch(action.tagId, reason), r => { setAction(null); deliver(r, true); setMsg({ text: `Códigos de ${r.ref} reemitidos (${r.count}). Los anteriores quedaron invalidados. Confirma que guardaste el archivo.` }); void reload(tags.page); }); return; }
        void run(action.kind === "retire" ? retireTag(action.tagId, reason) : unlockLockedTag(action.tagId, reason), () => {
        setMsg({ text: action.kind === "retire" ? "Chapita retirada. Quedó registrada en la auditoría." : "Chapita desbloqueada. Quedó registrada en la auditoría." }); setAction(null); void reload(tags.page);
      }); }}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-lg font-black text-slate-950 dark:text-white">{ACTION_TEXT[action.kind].title}</h2>
          <button type="button" onClick={() => setAction(null)} aria-label="Cerrar" className={`${btn} min-h-9 px-2`}><X size={16} aria-hidden /></button>
        </div>
        <p className="mt-1 break-all font-mono text-sm">{action.code}</p>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{action.kind === "reissue" ? `Se generarán nuevos códigos privados para ${action.count} chapitas sin activar. Los códigos anteriores dejarán de funcionar de inmediato. El código público, el QR y las chapitas ya activadas no cambian.` : ACTION_TEXT[action.kind].detail}</p>
        <label className="mt-3 block text-xs font-bold text-slate-600 dark:text-slate-300">Motivo (queda en la auditoría)
          <input className={`mt-1 ${field}`} value={reason} onChange={e => setReason(e.target.value)} minLength={5} maxLength={200} required /></label>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setAction(null)} className={`${btn} border border-slate-300 dark:border-slate-700`}>Cancelar</button>
          <button type="submit" disabled={busy} className={`${btn} text-white ${action.kind === "retire" ? "bg-red-600" : action.kind === "reissue" ? "bg-amber-600" : "bg-blue-600"}`}>{ACTION_TEXT[action.kind].submit}</button>
        </div>
      </form>
    </div>}

    {retiring && <RetirarLoteDialog batchId={retiring} onClose={() => setRetiring(null)}
      onDone={text => { setRetiring(null); setMsg({ text }); void reload(); }} />}
    {pending && <div role="alertdialog" aria-modal="true" aria-labelledby="pending-title" className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
      <div className={`${card} w-full max-w-lg`}>
        <h2 id="pending-title" className="flex items-center gap-2 text-lg font-black text-slate-950 dark:text-white"><KeyRound size={18} className="text-amber-600" aria-hidden /> Archivo confidencial de códigos privados</h2>
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">Tu navegador inició la descarga de <b className="break-all font-mono text-xs">{pending.filename}</b> ({pending.count} códigos{pending.reissue ? ", reemisión" : ""}). SmartNFC no puede comprobar que el archivo se haya guardado.</p>
        <ul className="mt-3 list-disc space-y-1 pl-5 text-xs text-slate-600 dark:text-slate-300">
          <li>Permite activar las chapitas: guárdalo en un lugar seguro y no lo envíes junto al archivo de códigos públicos.</li>
          <li>Abre el archivo y verifica que contiene los códigos antes de confirmar.</li>
          <li>Al confirmar, los códigos se borran de esta página y no podrán volver a descargarse.</li>
        </ul>
        <button type="button" onClick={() => saveFile(pending.filename, pending.csv, "text/csv;charset=utf-8")} className={`${btn} mt-4 w-full border border-slate-300 dark:border-slate-700`}><Download size={16} aria-hidden /> Descargar de nuevo</button>
        <label className="mt-4 flex items-start gap-2 text-sm font-semibold"><input type="checkbox" className="mt-0.5 size-4 accent-blue-600" checked={savedOk} onChange={e => setSavedOk(e.target.checked)} /> Guardé el archivo en un lugar seguro y verifiqué que se abre correctamente.</label>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          <button type="button" onClick={() => { setPending(null); setMsg({ text: `Archivo de ${pending.ref} descartado sin confirmar. Si no lo tienes, reemite los códigos del lote.`, error: true }); }} className={`${btn} border border-red-500/40 text-red-600`}>No lo guardé: descartar</button>
          <button type="button" disabled={!savedOk} onClick={() => { setPending(null); setMsg({ text: `Confirmaste que guardaste el archivo de ${pending.ref}. Los códigos se borraron de esta página.` }); }} className={`${btn} bg-blue-600 text-white`}>Confirmar y borrar de la página</button>
        </div>
      </div>
    </div>}
  </div>;
}

const ACTION_TEXT = {
  retire: { title: "Retirar chapita", submit: "Retirar", detail: "El retiro es definitivo: la chapita no podrá activarse nunca." },
  unlock: { title: "Desbloquear chapita", submit: "Desbloquear", detail: "El enfriamiento vence solo; desbloquear lo termina ahora y reinicia la escalada de intentos fallidos." },
  reissue: { title: "Reemitir códigos privados", submit: "Reemitir", detail: "" },
} as const;

function Stat({ label, value, hint }: { label: string; value: number; hint: ReactNode }) {
  return <div className={card.replace("p-5", "p-4")}>
    <p className="text-[11px] font-black uppercase tracking-wider text-slate-500">{label}</p>
    <p className="mt-1 text-3xl font-black text-slate-950 dark:text-white">{value}</p>
    <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
  </div>;
}
