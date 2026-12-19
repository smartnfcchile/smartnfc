"use client";

// Detalle de un lote: unidades (número permanente, código público, SKU, estado de producción y estado de activación
// leído de la solución de origen), asignación auditada de SKU con vista previa obligatoria y regeneración del manifiesto.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { compressSerials } from "../../../../../lib/production/manufacturing-order";
import type { Issue } from "../../../../../lib/production/pet-manifest";
import type { Selection, SkuPlan } from "../../../../../lib/production/identity";
import { applySkuAction, previewSkuAction, regenerateManifestAction } from "../../identity-actions";
import { chileDateTime } from "../../../../../lib/production/time";
import { BATCH_STATUS, PRODUCTION_STATUS, REGISTERED_NOTICE, SOURCE_STATUS, btnGhost, btnPrimary, card, field, label, stat, statKey } from "../../ui";

type Unit = { id: string; serial: number; productionStatus: string; skuId: string | null; publicCode: string; sourceStatus: string };
type Data = {
  batch: { id: string; ref: string; line: string; label: string; status: string; unitCount: number; plannedQuantity: number; sha256: string; manifestVersion: number; generatedAt: string; importedAt: string };
  units: Unit[]; skus: { id: string; sku: string; name: string; active: boolean }[];
};
type History = { id: string; action: string; actor: string; createdAt: string; metadata: string }[];

function save(filename: string, data: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
const pad = (n: number, count: number) => String(n).padStart(Math.max(4, String(count).length), "0");
const ACTIONS: Record<string, string> = { PRODUCTION_BATCH_IMPORT: "Registro del lote", PRODUCTION_UNIT_SKU_ASSIGN: "Asignación de SKU",
  PRODUCTION_BATCH_RETIRE: "Retiro definitivo del lote" };

export default function LoteClient({ data, history }: { data: Data; history: History }) {
  const router = useRouter();
  const { batch, units, skus } = data;
  const skuCode = useMemo(() => new Map(skus.map(s => [s.id, s.sku])), [skus]);
  const [filterStatus, setFilterStatus] = useState("");
  const [filterSku, setFilterSku] = useState("");
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [target, setTarget] = useState<string>("");
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [pending, setPending] = useState<{ selection: Selection; plan: SkuPlan } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string; issues?: Issue[] } | null>(null);
  const [regen, setRegen] = useState<{ sha256: string; matches: boolean; filename: string; text: string } | null>(null);

  const distribution = useMemo(() => {
    const d = new Map<string, number>();
    for (const u of units) { const k = u.skuId ? skuCode.get(u.skuId) ?? "?" : "SIN SKU"; d.set(k, (d.get(k) ?? 0) + 1); }
    return [...d].sort((a, b) => a[0].localeCompare(b[0]));
  }, [units, skuCode]);
  const statusCounts = useMemo(() => {
    const d: Record<string, number> = {};
    for (const u of units) d[u.sourceStatus] = (d[u.sourceStatus] ?? 0) + 1;
    return d;
  }, [units]);
  const shown = units.filter(u => (!filterStatus || u.sourceStatus === filterStatus)
    && (!filterSku || (filterSku === "NONE" ? !u.skuId : u.skuId === filterSku))
    && (!q.trim() || u.publicCode.includes(q.trim().toUpperCase()) || String(u.serial) === q.trim().replace(/^0+/, "")));
  const targetSku = target === "NONE" ? null : target || undefined;

  async function preview(selection: Selection) {
    if (targetSku === undefined) return setMsg({ tone: "error", text: "Elige el SKU de destino." });
    setBusy(true); setMsg(null); setPending(null);
    const r = await previewSkuAction(batch.id, selection, targetSku);
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error, issues: r.issues });
    setPending({ selection, plan: r.plan });
  }
  async function confirm() {
    if (!pending) return;
    setBusy(true); setMsg(null);
    const r = await applySkuAction(batch.id, pending.selection, pending.plan.target?.id ?? null, pending.plan.token);
    setBusy(false);
    if (!r.ok) { setPending(null); return setMsg({ tone: "error", text: r.error, issues: r.issues }); }
    setPending(null); setPicked(new Set());
    setMsg({ tone: "ok", text: `SKU aplicado a ${r.plan.applied} unidad(es). La numeración y la huella del manifiesto no cambian.` });
    router.refresh();
  }
  async function onRegenerate() {
    setBusy(true); setMsg(null);
    const r = await regenerateManifestAction(batch.id);
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error });
    setRegen(r.manifest);
  }
  const toggle = (s: number) => setPicked(p => { const n = new Set(p); if (n.has(s)) n.delete(s); else n.add(s); return n; });
  const allShownPicked = shown.length > 0 && shown.every(u => picked.has(u.serial));

  return <div className="space-y-5">
    <p role="note" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs font-bold text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">{REGISTERED_NOTICE}</p>

    <section className={card}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={stat}><p className={statKey}>Referencia</p><p className="font-mono text-sm font-bold">{batch.ref}</p></div>
        <div className={stat}><p className={statKey}>Cantidad registrada</p><p className="text-sm font-bold">{units.length} de {batch.unitCount} (prevista {batch.plannedQuantity})</p></div>
        <div className={stat}><p className={statKey}>Estado de fabricación</p><p className="text-sm font-bold">{BATCH_STATUS[batch.status] ?? batch.status}</p></div>
        <div className={stat}><p className={statKey}>Sin SKU</p><p className="text-sm font-bold">{units.filter(u => !u.skuId).length}</p></div>
      </div>
      <div className={`${stat} mt-3`}><p className={statKey}>Huella SHA-256 aprobada · manifiesto v{batch.manifestVersion}</p><p className="break-all font-mono text-xs">{batch.sha256}</p></div>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className={stat}><p className={statKey}>Distribución por SKU</p>
          <div className="mt-1 flex flex-wrap gap-1.5">{distribution.map(([k, n]) => <span key={k} className="rounded-lg bg-white px-2 py-0.5 font-mono text-xs font-bold ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">{k}: {n}</span>)}</div></div>
        <div className={stat}><p className={statKey}>Estado de activación (solución de origen)</p>
          <div className="mt-1 flex flex-wrap gap-1.5">{Object.entries(statusCounts).map(([k, n]) => <span key={k} className={`rounded-lg px-2 py-0.5 text-xs font-bold ${SOURCE_STATUS[k]?.cls ?? ""}`}>{SOURCE_STATUS[k]?.text ?? k}: {n}</span>)}</div></div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link href={`/superadmin/produccion/lotes/${batch.id}/orden${picked.size ? `?sel=${encodeURIComponent(compressSerials([...picked]).replace(/ /g, ""))}` : ""}`} className={btnPrimary}>
          Preparar orden de fabricación{picked.size ? ` (${picked.size} seleccionada${picked.size === 1 ? "" : "s"})` : ""}
        </Link>
        <button type="button" disabled={busy} onClick={() => void onRegenerate()} className={btnGhost}>Regenerar manifiesto desde la base</button>
        {regen && <>
          <span className={`text-sm font-bold ${regen.matches ? "text-emerald-700 dark:text-emerald-400" : "text-red-600"}`}>
            {regen.matches ? "La huella regenerada coincide con la aprobada." : "ALERTA: la huella regenerada NO coincide con la aprobada."}
          </span>
          <button type="button" onClick={() => save(regen.filename.replace(/\.json$/, "-USO-INTERNO.json"), regen.text, "application/json")} className={btnGhost}>Descargar manifiesto (uso interno)</button>
          <span className="w-full break-all font-mono text-[11px] text-slate-500">Regenerada: {regen.sha256}</span>
        </>}
      </div>
    </section>

    <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">Asignar o corregir SKU</h2>
      <p className="mt-1 text-xs text-slate-500">Individual, por selección o por rango. Siempre se muestra una vista previa antes de confirmar; cada cambio queda auditado con operador, fecha, valor anterior y nuevo.</p>
      <div className="mt-4 grid gap-4 md:grid-cols-4">
        <label className={label}>SKU de destino
          <select className={field} value={target} onChange={e => { setTarget(e.target.value); setPending(null); }}>
            <option value="">Elegir…</option>
            {skus.filter(s => s.active).map(s => <option key={s.id} value={s.id}>{s.sku} · {s.name}</option>)}
            <option value="NONE">Quitar SKU (sin SKU)</option>
          </select>
        </label>
        <label className={label}>Desde el número<input type="number" min={1} max={batch.unitCount} className={field} value={from} onChange={e => setFrom(e.target.value)} /></label>
        <label className={label}>Hasta el número<input type="number" min={1} max={batch.unitCount} className={field} value={to} onChange={e => setTo(e.target.value)} /></label>
        <div className="flex items-end gap-2">
          <button type="button" disabled={busy || !from || !to} className={btnGhost} onClick={() => void preview({ mode: "range", from: Number(from), to: Number(to) })}>Vista previa del rango</button>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="font-bold">{picked.size} unidad(es) seleccionada(s) en la tabla</span>
        <button type="button" disabled={busy || !picked.size} className={btnGhost} onClick={() => void preview({ mode: "serials", serials: [...picked] })}>Vista previa de la selección</button>
        {!!picked.size && <button type="button" className="text-xs font-bold text-slate-500 underline" onClick={() => setPicked(new Set())}>Limpiar selección</button>}
      </div>

      {pending && <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100">
        <p className="font-black">Vista previa · SKU nuevo: {pending.plan.target?.sku ?? "SIN SKU"}</p>
        <p className="mt-1">Seleccionadas: <b>{pending.plan.selected}</b> · Afectadas: <b>{pending.plan.affected}</b> · Sin cambio: <b>{pending.plan.unchanged}</b> · Sin SKU en el lote: <b>{pending.plan.withoutSkuBefore} → {pending.plan.withoutSkuAfter}</b></p>
        {pending.plan.changes.length > 0 && <table className="mt-2 w-full text-left text-xs"><thead><tr><th className="pr-3">SKU anterior</th><th className="pr-3">SKU nuevo</th><th className="pr-3">Unidades</th><th>Números</th></tr></thead>
          <tbody>{pending.plan.changes.map((c, i) => <tr key={i}><td className="pr-3 font-mono">{c.from ?? "SIN SKU"}</td><td className="pr-3 font-mono">{c.to ?? "SIN SKU"}</td><td className="pr-3">{c.count}</td><td className="font-mono">{c.serials}</td></tr>)}</tbody></table>}
        <div className="mt-2 grid gap-2 md:grid-cols-2 text-xs">
          <p><b>Distribución actual:</b> {Object.entries(pending.plan.before).map(([k, n]) => `${k} ${n}`).join(" · ")}</p>
          <p><b>Distribución resultante:</b> {Object.entries(pending.plan.after).map(([k, n]) => `${k} ${n}`).join(" · ")}</p>
        </div>
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={busy || !pending.plan.affected} className={btnPrimary} onClick={() => void confirm()}>Confirmar {pending.plan.affected} cambio(s)</button>
          <button type="button" className={btnGhost} onClick={() => setPending(null)}>Cancelar</button>
        </div>
      </div>}
      {msg && <div role={msg.tone === "error" ? "alert" : "status"} className={`mt-3 rounded-xl border p-3 text-sm font-bold ${msg.tone === "error" ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200" : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"}`}>
        {msg.text}{!!msg.issues?.length && <ul className="mt-1 list-disc pl-4 text-xs font-normal">{msg.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>}
      </div>}
    </section>

    <section className={card}>
      <div className="flex flex-wrap items-end gap-3">
        <h2 className="mr-auto text-lg font-black text-slate-950 dark:text-white">Unidades ({shown.length} de {units.length})</h2>
        <label className={label}>Buscar<input className={field} value={q} onChange={e => setQ(e.target.value)} placeholder="Número o código" /></label>
        <label className={label}>Activación<select className={field} value={filterStatus} onChange={e => setFilterStatus(e.target.value)}>
          <option value="">Todas</option>{Object.entries(SOURCE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.text}</option>)}</select></label>
        <label className={label}>SKU<select className={field} value={filterSku} onChange={e => setFilterSku(e.target.value)}>
          <option value="">Todos</option><option value="NONE">Sin SKU</option>{skus.map(s => <option key={s.id} value={s.id}>{s.sku}</option>)}</select></label>
      </div>
      <div className="mt-3 max-h-[36rem] overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-white text-[11px] uppercase tracking-wider text-slate-500 dark:bg-slate-900"><tr>
            <th className="py-2 pr-2"><input type="checkbox" aria-label="Seleccionar las unidades visibles" checked={allShownPicked}
              onChange={() => setPicked(p => { const n = new Set(p); for (const u of shown) { if (allShownPicked) n.delete(u.serial); else n.add(u.serial); } return n; })} /></th>
            <th className="py-2 pr-3">Nº</th><th className="py-2 pr-3">Código público</th><th className="py-2 pr-3">SKU</th><th className="py-2 pr-3">Producción</th><th className="py-2">Activación (origen)</th>
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{shown.map(u => <tr key={u.id} className={u.sourceStatus === "RETIRED" ? "opacity-60" : ""}>
            <td className="py-1.5 pr-2"><input type="checkbox" aria-label={`Seleccionar unidad ${u.serial}`} checked={picked.has(u.serial)} onChange={() => toggle(u.serial)} /></td>
            <td className="py-1.5 pr-3 font-mono font-bold">{pad(u.serial, batch.unitCount)}</td>
            <td className="py-1.5 pr-3 font-mono text-xs">{u.publicCode}</td>
            <td className="py-1.5 pr-3 font-mono text-xs">{u.skuId ? skuCode.get(u.skuId) : <span className="text-slate-400">sin SKU</span>}</td>
            <td className="py-1.5 pr-3 text-xs">{PRODUCTION_STATUS[u.productionStatus] ?? u.productionStatus}</td>
            <td className="py-1.5"><span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${SOURCE_STATUS[u.sourceStatus]?.cls ?? ""}`}>{SOURCE_STATUS[u.sourceStatus]?.text ?? u.sourceStatus}</span></td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>

    <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">Historial auditado</h2>
      {!history.length ? <p className="mt-2 text-sm text-slate-500">Sin registros.</p> :
        <ul className="mt-2 space-y-2 text-xs">{history.map(h => <li key={h.id} className={stat}>
          <p className="font-bold">{ACTIONS[h.action] ?? h.action} · {h.actor} · {chileDateTime(h.createdAt)} (hora de Chile)</p>
          <p className="mt-1 break-all font-mono text-[11px] text-slate-600 dark:text-slate-400">{h.metadata}</p>
        </li>)}</ul>}
    </section>
  </div>;
}
