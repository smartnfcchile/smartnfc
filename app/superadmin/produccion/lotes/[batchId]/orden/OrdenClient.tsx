"use client";

// Preparación de una orden de fabricación (P2b + E1.7). El navegador calcula la vista previa; la orden se emite y se guarda en
// el servidor, que vuelve a comprobar todo. La clave de solicitud se conserva en la pestaña: un doble clic, una recarga o una
// conexión perdida nunca emiten dos órdenes.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import {
  DEFAULT_PRINT, DEFAULT_QR_MM, DEMO_MARK, compareOrderWithSnapshot, compressSerials, dimensionsText, evaluateSelection,
  parseOrder, parseSerialList, planSections, specText,
  type OrderSnapshot, type PrintConfig, type SelectionInput,
} from "../../../../../../lib/production/manufacturing-order";
import { commercialBlockers, reviewToken, type OrderGate } from "../../../../../../lib/production/order-rules";
import { LIMITS } from "../../../../../../lib/production/qr-sheet";
import type { Issue } from "../../../../../../lib/production/pet-manifest";
import { orderSnapshotAction } from "../../../identity-actions";
import { findOrderAction, issueOrderAction } from "../../../order-actions";
import { REGISTERED_NOTICE, btnGhost, btnPrimary, card, field, label, stat, statKey } from "../../../ui";

const h2 = "text-lg font-black text-slate-950 dark:text-white";
const step = "mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-xs font-black text-white";
const alertCls = (tone: "ok" | "error" | "warn") => `mt-3 rounded-xl border p-3 text-sm font-bold ${tone === "error"
  ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
  : tone === "warn" ? "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100"
  : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"}`;

type Replaces = { id: string; orderRef: string; supplier: string; print: PrintConfig; qrMmBySku: Record<string, string> } | null;
type Pending = { requestKey: string; config: string };
type Msg = { tone: "ok" | "error" | "warn"; text: string; issues?: Issue[] } | null;

export default function OrdenClient({ initial, initialGate, initialSelection, replaces }: { initial: OrderSnapshot; initialGate: OrderGate; initialSelection: string; replaces: Replaces }) {
  const router = useRouter();
  const [gate, setGate] = useState(initialGate);
  const [snap, setSnap] = useState(initial);
  const { batch } = snap;
  const [scope, setScope] = useState<"all" | "serials">(initialSelection ? "serials" : "all");
  const [serialsText, setSerialsText] = useState(initialSelection);
  const [skuFilter, setSkuFilter] = useState<Set<string>>(new Set());
  const [qr, setQr] = useState<Record<string, string>>(replaces?.qrMmBySku ?? {});
  const [print, setPrint] = useState<PrintConfig>(replaces?.print ?? DEFAULT_PRINT);
  const [supplier, setSupplier] = useState(replaces?.supplier ?? "");
  const [notes, setNotes] = useState("");
  const [found, setFound] = useState<{ id: string; orderRef: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  // Contraste de una orden previamente aprobada.
  const [checkFile, setCheckFile] = useState<{ name: string; text: string } | null>(null);
  const [checkSha, setCheckSha] = useState("");
  const [checkMsg, setCheckMsg] = useState<Msg>(null);

  const parsedSerials = useMemo(() => parseSerialList(serialsText, batch.unitCount), [serialsText, batch.unitCount]);
  const selection: SelectionInput = useMemo(() => ({
    selection: scope === "all" ? { scope: "all" } : { scope: "serials", serials: parsedSerials.serials },
    skus: [...skuFilter],
  }), [scope, parsedSerials, skuFilter]);
  const evaluation = useMemo(() => evaluateSelection(snap, selection), [snap, selection]);
  const specs = useMemo(() => new Map(snap.skus.map(s => [s.sku, s])), [snap.skus]);
  const qrMmBySku = useMemo(() => Object.fromEntries(evaluation.bySku.map(s => [s.sku, Number(qr[s.sku] ?? DEFAULT_QR_MM)])), [evaluation.bySku, qr]);
  const sections = useMemo(() => planSections(evaluation.eligible, print, qrMmBySku, specs), [evaluation.eligible, print, qrMmBySku, specs]);
  const skusInLot = useMemo(() => {
    const used = new Set(snap.units.map(u => u.skuId));
    return snap.skus.filter(s => used.has(s.id));
  }, [snap]);
  const blocking = [
    ...(!batch.manifestMatches ? ["La regeneración del manifiesto no coincide con la huella aprobada."] : []),
    ...(scope === "serials" ? parsedSerials.errors : []),
    ...(scope === "serials" && !parsedSerials.serials.length ? ["Indica los números de fabricación a incluir."] : []),
    ...(evaluation.unknownSkus.length ? [`SKU desconocidos en el filtro: ${evaluation.unknownSkus.join(", ")}.`] : []),
    ...(!evaluation.eligible.length ? ["No hay unidades elegibles en la selección."] : []),
    ...sections.flatMap(s => s.errors.map(e => `${s.sku}: ${e}`)),
    ...commercialBlockers(snap, gate, evaluation, print, qrMmBySku).map(i => i.message),
    ...(!supplier.trim() ? ["Indica el proveedor."] : []),
  ];
  const taken = new Set(gate.commitments.map(c => c.serial));
  const free = evaluation.eligible.filter(u => !taken.has(u.serial)).map(u => u.serial);
  const config = JSON.stringify([selection, qrMmBySku, print, supplier, notes, replaces?.id ?? null]);
  const totalPages = sections.reduce((n, s) => n + (s.layout?.pages ?? 0), 0);

  const storageKey = `smartnfc-orden-${batch.id}`;

  // Recarga o conexión perdida: si la última solicitud de esta pestaña sí emitió la orden, se muestra.
  useEffect(() => {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return;
    let live = true;
    (async () => {
      const r = await findOrderAction((JSON.parse(raw) as Pending).requestKey);
      if (live && r.ok && r.found) { setFound(r.found); sessionStorage.removeItem(storageKey); }
    })().catch(() => undefined);
    return () => { live = false; };
  }, [storageKey]);

  async function refresh() {
    const r = await orderSnapshotAction(batch.id);
    if (!r.ok) throw new Error(r.error);
    setSnap(r.snapshot); setGate(r.gate);
    return r.snapshot;
  }

  async function emit() {
    setBusy(true); setMsg(null);
    // La misma configuración reutiliza su clave; una configuración distinta es otra solicitud.
    const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "null") as Pending | null;
    const pending: Pending = saved?.config === config ? saved : { requestKey: crypto.randomUUID(), config };
    sessionStorage.setItem(storageKey, JSON.stringify(pending));
    try {
      const r = await issueOrderAction({ batchId: batch.id, requestKey: pending.requestKey, selection, print, qrMmBySku, supplier, notes, replacesOrderId: replaces?.id ?? null,
        reviewed: await reviewToken(snap, evaluation, qrMmBySku) });
      if (r.ok) { sessionStorage.removeItem(storageKey); router.push(`/superadmin/produccion/ordenes/${r.result.id}`); return; }
      if (r.uncertain) throw new Error("uncertain");
      setMsg({ tone: "error", text: r.error, issues: r.issues });
      await refresh().catch(() => undefined);
    } catch {
      const r = await findOrderAction(pending.requestKey).catch(() => null);
      if (r?.ok && r.found) { sessionStorage.removeItem(storageKey); router.push(`/superadmin/produccion/ordenes/${r.found.id}`); return; }
      setMsg({ tone: "warn", text: r?.ok ? "La orden no se emitió. Puedes volver a intentarlo." : "No se pudo confirmar el resultado. Vuelve a pulsar «Emitir orden»: la misma solicitud nunca emite dos órdenes." });
    } finally { setBusy(false); }
  }

  async function verifyOrder() {
    if (!checkFile) return;
    setBusy(true); setCheckMsg(null);
    try {
      if (!/^[0-9a-f]{64}$/i.test(checkSha.trim())) { setCheckMsg({ tone: "error", text: "Indica la huella SHA-256 aprobada de la orden (64 caracteres hexadecimales), registrada fuera del archivo." }); return; }
      const parsed = await parseOrder(checkFile.text, { approvedSha256: checkSha, expectedRef: batch.ref });
      if (!parsed.ok) { setCheckMsg({ tone: "error", text: "La orden no supera la verificación.", issues: parsed.errors }); return; }
      const fresh = await refresh();
      const cmp = compareOrderWithSnapshot(parsed.order, fresh);
      setCheckMsg(cmp.errors.length
        ? { tone: "error", text: "La orden ya no corresponde al estado actual del lote. No se actualiza: emite una orden nueva (nueva revisión).", issues: cmp.errors }
        : cmp.physical.length ? { tone: "warn", text: "La orden es íntegra y sus unidades coinciden, pero cambiaron especificaciones FÍSICAS de sus modelos. Revísalas con el fabricante:", issues: [...cmp.physical, ...cmp.warnings] }
        : cmp.warnings.length ? { tone: "warn", text: "La orden es íntegra y sus unidades coinciden, con observaciones:", issues: cmp.warnings }
        : { tone: "ok", text: "Orden íntegra y coincidente con el estado actual del lote. " });
    } catch (e) { setCheckMsg({ tone: "error", text: e instanceof Error ? e.message : "No se pudo verificar la orden." }); }
    finally { setBusy(false); }
  }

  const setP = <K extends keyof PrintConfig>(k: K, v: PrintConfig[K]) => setPrint(p => ({ ...p, [k]: v }));
  const numIn = (v: string) => (v === "" ? NaN : Number(v));

  return <div className="space-y-5">
    {snap.demo && <p role="note" className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm font-black text-red-800 dark:bg-red-950/40 dark:text-red-200">{DEMO_MARK} · Entorno de desarrollo: toda orden emitida aquí es ficticia.</p>}
    <p role="note" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-xs font-bold text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200">
      {REGISTERED_NOTICE} La orden indica qué fabricar; no registra fabricación, control de calidad ni stock. Al emitirla queda guardada con sus especificaciones y sus unidades quedan comprometidas.
    </p>
    {found && <p role="status" className={alertCls("ok")}>Tu última solicitud ya emitió la orden <Link className="font-mono underline" href={`/superadmin/produccion/ordenes/${found.id}`}>{found.orderRef}</Link>.</p>}
    {replaces && <p role="note" className={alertCls("warn")}>Orden de reemplazo: se emitirá como revisión siguiente de la orden cancelada {replaces.orderRef}.</p>}
    {!batch.manifestMatches && <p role="alert" className={alertCls("error")}>La regeneración del manifiesto no coincide con la huella aprobada. No se pueden emitir órdenes para este lote.</p>}

    <section className={card}>
      <h2 className={h2}><span className={step}>1</span>Seleccionar unidades</h2>
      <div className="mt-3 flex flex-wrap gap-4 text-sm font-bold">
        <label className="flex items-center gap-2"><input type="radio" name="scope" checked={scope === "all"} onChange={() => setScope("all")} />Todas las unidades elegibles del lote</label>
        <label className="flex items-center gap-2"><input type="radio" name="scope" checked={scope === "serials"} onChange={() => setScope("serials")} />Números o rangos de fabricación</label>
      </div>
      {scope === "serials" && <label className={`${label} mt-3`}>Números (individuales o rangos, no correlativos: ej. 1-19, 21, 41-60)
        <input className={`${field} font-mono`} value={serialsText} onChange={e => setSerialsText(e.target.value)} placeholder="1-20, 35, 40-45" /></label>}
      <fieldset className="mt-4">
        <legend className={label}>Modelos (SKU) a incluir · ninguno marcado = todos</legend>
        <div className="mt-2 flex flex-wrap gap-2">{skusInLot.map(s => <label key={s.id} className="flex items-center gap-1.5 rounded-lg bg-slate-50 px-2 py-1 font-mono text-xs font-bold ring-1 ring-slate-200 dark:bg-slate-950 dark:ring-slate-700">
          <input type="checkbox" checked={skuFilter.has(s.sku)} onChange={() => setSkuFilter(f => { const n = new Set(f); if (n.has(s.sku)) n.delete(s.sku); else n.add(s.sku); return n; })} />{s.sku}{!s.active && " (deshabilitado)"}</label>)}</div>
      </fieldset>
    </section>

    <section className={card}>
      <h2 className={h2}><span className={step}>2</span>Elegibilidad</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div className={stat}><p className={statKey}>Total del lote</p><p className="text-lg font-black">{evaluation.lotTotal}</p></div>
        <div className={stat}><p className={statKey}>En la selección</p><p className="text-lg font-black">{evaluation.inScope}</p></div>
        <div className={stat}><p className={statKey}>Seleccionadas elegibles</p><p className="text-lg font-black text-emerald-700 dark:text-emerald-400">{evaluation.eligible.length}</p></div>
        <div className={stat}><p className={statKey}>Excluidas</p><p className="text-lg font-black text-red-700 dark:text-red-400">{evaluation.excludedCount}</p></div>
        <div className={stat}><p className={statKey}>Sin SKU en el lote</p><p className="text-lg font-black">{evaluation.lotWithoutSku}</p></div>
      </div>
      {scope === "serials" && parsedSerials.duplicates.length > 0 && <p className={alertCls("warn")}>Números repetidos en la selección (se consideran una sola vez): {parsedSerials.duplicates.join(", ")}</p>}
      {evaluation.excluded.length > 0 && <table className="mt-3 w-full text-left text-sm"><thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr><th className="py-1 pr-3">Motivo de exclusión</th><th className="py-1 pr-3">Unidades</th><th className="py-1">Números</th></tr></thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{evaluation.excluded.map(x => <tr key={x.reason}><td className="py-1.5 pr-3 font-bold">{x.text}</td><td className="py-1.5 pr-3">{x.count}</td><td className="py-1.5 font-mono text-xs">{x.serials}</td></tr>)}</tbody></table>}
      {taken.size > 0 && <div className={alertCls("warn")}>Unidades del lote comprometidas o retenidas por otras órdenes: {compressSerials([...taken])}
        {free.length > 0 && free.length < evaluation.eligible.length && <button type="button" className={`${btnGhost} ml-3 bg-white dark:bg-slate-900`} onClick={() => { setScope("serials"); setSerialsText(compressSerials(free)); }}>Usar solo las {free.length} disponibles</button>}</div>}
      {!evaluation.excluded.length && <p className="mt-3 text-sm text-slate-500">Ninguna unidad de la selección queda excluida.</p>}
    </section>

    <section className={card}>
      <h2 className={h2}><span className={step}>3</span>Distribución por SKU y tamaño de QR</h2>
      <p className="mt-1 text-xs text-slate-500">El tamaño del QR es el del símbolo SIN zona de silencio. Los valores son propuestas: los mínimos por modelo se fijan después de las pruebas físicas con el fabricante.</p>
      {!sections.length ? <p className="mt-3 text-sm text-slate-500">Sin unidades elegibles.</p> :
        <div className="mt-3 overflow-auto"><table className="w-full text-left text-sm"><thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr>
          <th className="py-1 pr-3">SKU</th><th className="py-1 pr-3">Modelo</th><th className="py-1 pr-3">Dimensiones</th><th className="py-1 pr-3">Especificación</th><th className="py-1 pr-3">Cantidad</th><th className="py-1 pr-3">Números</th><th className="py-1 pr-3">QR (mm)</th><th className="py-1">Páginas</th></tr></thead>
          <tbody className="divide-y divide-slate-100 align-top dark:divide-slate-800">{sections.map(s => { const spec = specs.get(s.sku)!; return <tr key={s.sku}>
            <td className="py-2 pr-3 font-mono text-xs font-bold">{s.sku}</td>
            <td className="py-2 pr-3 text-xs">{spec.name}</td>
            <td className="py-2 pr-3 text-xs">{dimensionsText(spec)}</td>
            <td className="py-2 pr-3 text-xs">{spec.specStatus === "CONFIRMED" ? "Confirmada" : <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-300">Referencial</span>}<br /><span className="text-slate-500">{specText(spec)}</span></td>
            <td className="py-2 pr-3 font-bold">{s.units.length}</td>
            <td className="py-2 pr-3 font-mono text-xs">{evaluation.bySku.find(b => b.sku === s.sku)?.serials}</td>
            <td className="py-2 pr-3"><input type="number" step="0.5" min={LIMITS.minQrMm} max={LIMITS.maxQrMm} aria-label={`Tamaño de QR para ${s.sku}`} className={`${field} w-20`} value={qr[s.sku] ?? String(DEFAULT_QR_MM)} onChange={e => setQr(q => ({ ...q, [s.sku]: e.target.value }))} />
              {[...s.errors, ...s.warnings].map((w, i) => <p key={i} className={`mt-1 max-w-56 text-[11px] font-bold ${s.errors.length ? "text-red-700" : "text-amber-700 dark:text-amber-400"}`}>{w}</p>)}</td>
            <td className="py-2">{s.layout?.pages ?? "—"}</td></tr>; })}
            <tr className="font-black"><td className="py-2 pr-3">TOTAL</td><td /><td /><td /><td className="py-2 pr-3">{evaluation.eligible.length}</td><td /><td /><td className="py-2">{totalPages}</td></tr>
          </tbody></table></div>}
    </section>

    <section className={card}>
      <h2 className={h2}><span className={step}>4</span>Plancha y datos de la orden</h2>
      <div className="mt-3 grid gap-4 md:grid-cols-3 lg:grid-cols-6">
        <label className={label}>Página<select className={field} value={print.format} onChange={e => setPrint(p => ({ ...p, format: e.target.value as PrintConfig["format"], customWidthMm: e.target.value === "CUSTOM" ? 300 : null, customHeightMm: e.target.value === "CUSTOM" ? 200 : null }))}>
          <option value="A4">A4</option><option value="A3">A3</option><option value="CUSTOM">Personalizada</option></select></label>
        {print.format === "CUSTOM" ? <>
          <label className={label}>Ancho (mm)<input type="number" className={field} value={print.customWidthMm ?? ""} onChange={e => setP("customWidthMm", numIn(e.target.value))} /></label>
          <label className={label}>Alto (mm)<input type="number" className={field} value={print.customHeightMm ?? ""} onChange={e => setP("customHeightMm", numIn(e.target.value))} /></label>
        </> : <label className={label}>Orientación<select className={field} value={print.orientation} onChange={e => setP("orientation", e.target.value as PrintConfig["orientation"])}><option value="portrait">Vertical</option><option value="landscape">Horizontal</option></select></label>}
        <label className={label}>Separación (mm)<input type="number" step="0.5" className={field} value={print.gapMm} onChange={e => setP("gapMm", numIn(e.target.value))} /></label>
        <label className={label}>Margen (mm)<input type="number" step="0.5" className={field} value={print.marginMm} onChange={e => setP("marginMm", numIn(e.target.value))} /></label>
        <label className={label}>Zona de silencio (módulos)<input type="number" min={4} max={10} className={field} value={print.quietModules} onChange={e => setP("quietModules", numIn(e.target.value))} /></label>
        <label className={label}>Número bajo el QR (pt)<input type="number" step="0.5" className={field} value={print.labelPt} onChange={e => setP("labelPt", numIn(e.target.value))} /></label>
      </div>
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <label className={label}>Proveedor<input className={field} maxLength={80} value={supplier} onChange={e => setSupplier(e.target.value)} required /></label>
        <label className={`${label} md:col-span-2`}>Observaciones (opcional, sin datos personales)<textarea className={field} maxLength={600} rows={2} value={notes} onChange={e => setNotes(e.target.value)} /></label>
      </div>
    </section>

    <section className={card}>
      <h2 className={h2}><span className={step}>5</span>Vista previa y emisión</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={stat}><p className={statKey}>Unidades</p><p className="text-lg font-black">{evaluation.eligible.length}</p></div>
        <div className={stat}><p className={statKey}>Modelos</p><p className="text-lg font-black">{sections.length}</p></div>
        <div className={stat}><p className={statKey}>Páginas</p><p className="text-lg font-black">{sections.length ? `1 portada + ${totalPages}` : "—"}</p></div>
        <div className={stat}><p className={statKey}>Manifiesto aprobado</p><p className="break-all font-mono text-[11px]">{batch.manifestSha256}</p></div>
      </div>
      {blocking.length > 0 && <div role="alert" className={alertCls("error")}>La orden no puede emitirse:<ul className="mt-1 list-disc pl-4 text-xs font-normal">{blocking.map((b, i) => <li key={i}>{b}</li>)}</ul></div>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} disabled={busy || blocking.length > 0} onClick={() => void emit()}>{busy ? "Emitiendo…" : "Emitir orden"}</button>
      </div>
      {msg && <div role={msg.tone === "error" ? "alert" : "status"} className={alertCls(msg.tone)}>{msg.text}{!!msg.issues?.length && <ul className="mt-1 list-disc pl-4 text-xs font-normal">{msg.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>}</div>}
    </section>

    <section className={card}>
      <h2 className={h2}>Contrastar un archivo de orden</h2>
      <p className="mt-1 text-xs text-slate-500">Comprueba que un archivo .json recibido sea íntegro y compáralo con el estado actual del lote. No emite ni descarga nada: los archivos de una orden emitida están en Órdenes de fabricación.</p>
      <div className="mt-3 grid gap-4 md:grid-cols-3">
        <label className={label}>Orden aprobada (.json)<input type="file" accept=".json,application/json" className={field} onChange={async e => { const f = e.target.files?.[0]; setCheckMsg(null); setCheckFile(f ? { name: f.name, text: await f.text() } : null); }} /></label>
        <label className={`${label} md:col-span-2`}>Huella SHA-256 aprobada de la orden<input className={`${field} font-mono`} value={checkSha} onChange={e => setCheckSha(e.target.value)} placeholder="64 caracteres hexadecimales" /></label>
      </div>
      <button type="button" className={`${btnGhost} mt-3`} disabled={busy || !checkFile} onClick={() => void verifyOrder()}>Verificar y contrastar</button>
      {checkMsg && <div role={checkMsg.tone === "error" ? "alert" : "status"} className={alertCls(checkMsg.tone)}>{checkMsg.text}{!!checkMsg.issues?.length && <ul className="mt-1 list-disc pl-4 text-xs font-normal">{checkMsg.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>}</div>}
    </section>
  </div>;
}
