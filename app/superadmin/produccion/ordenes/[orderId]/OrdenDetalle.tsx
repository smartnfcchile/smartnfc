"use client";

// Orden guardada (E1.7). Los archivos se generan siempre desde la instantánea histórica, nunca desde el catálogo actual.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { DEMO_MARK, compressSerials, dimensionsText, parseSerialList, specText } from "../../../../../lib/production/manufacturing-order";
import { CANCELLED_MARK, CANCEL_REASON_MAX, CANCEL_REASON_MIN, orderPublicFiles } from "../../../../../lib/production/order-rules";
import type { OrderDetail } from "../../../../../lib/production/orders";
import type { Issue } from "../../../../../lib/production/pet-manifest";
import { chileDateTime } from "../../../../../lib/production/time";
import { cancelOrderAction, handoffOrderAction, packageOrderAction, verifyPhysicalAction } from "../../order-actions";
import { ORDER_STATUS, PRODUCTION_STATUS, btn, btnGhost, btnPrimary, card, field, label, saveFile, stat, statKey } from "../../ui";

const h2 = "text-lg font-black text-slate-950 dark:text-white";
const HISTORY: Record<string, string> = { PRODUCTION_ORDER_ISSUE: "Orden emitida", PRODUCTION_ORDER_HANDOFF: "Archivos descargados para el proveedor", PRODUCTION_ORDER_PACKAGE: "Paquete ZIP descargado", PRODUCTION_ORDER_CANCEL: "Orden cancelada", PRODUCTION_ORDER_PHYSICAL_CHECK: "Verificación física: unidades liberadas" };
const errorBox = "mt-3 rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-bold text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200";
const warnBox = "mt-3 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100";

export default function OrdenDetalle({ data }: { data: OrderDetail }) {
  const router = useRouter();
  const { order } = data;
  const cancelled = data.status === "CANCELLED";
  const [onlySku, setOnlySku] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; issues?: Issue[] } | null>(null);
  const [reason, setReason] = useState("");
  const [confirmRef, setConfirmRef] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [verified, setVerified] = useState("");
  const [zip, setZip] = useState<{ filename: string; sha256: string } | null>(null);
  const handedOff = !!data.handedOffAt, held = data.heldSerials;
  const parsed = parseSerialList(verified, order?.batch.unitCount ?? 0);
  const free = order ? order.units.map(u => u.serial).filter(n => !held.includes(n)) : [];

  /** Primero queda registrada la entrega (y si la orden se canceló entretanto); solo después se genera el archivo. */
  async function download(kind: "pdf" | "json" | "csv", sku?: string) {
    setBusy(true); setError(null);
    try {
      const h = await handoffOrderAction(data.id);
      if (!h.ok) { setError({ text: `No se descargó nada: ${h.error}` }); return; }
      const isCancelled = h.result.cancelled;
      if (kind === "pdf") {
        const { renderOrderPdf } = await import("../../../../../lib/production/order-pdf");
        const r = await renderOrderPdf(order!, { onlySku: sku || undefined, cancelled: isCancelled });
        saveFile(r.filename, r.bytes as BlobPart, "application/pdf");
      } else {
        const f = orderPublicFiles(order!, isCancelled)[kind];
        if (!f) { setError({ text: "La orden está cancelada: el CSV de producción ya no se entrega." }); router.refresh(); return; }
        saveFile(f.name, f.text, kind === "json" ? "application/json" : "text/csv;charset=utf-8");
      }
      if (!handedOff || isCancelled !== cancelled) router.refresh();
    } catch { setError({ text: "No se pudo generar el archivo." }); } finally { setBusy(false); }
  }
  /** El servidor arma el ZIP, registra la entrega y recién entonces responde. */
  async function downloadPackage() {
    setBusy(true); setError(null); setZip(null);
    try {
      const r = await packageOrderAction(data.id);
      if (!r.ok) setError({ text: `No se descargó nada: ${r.error}` });
      else { saveFile(r.package.filename, r.package.bytes as BlobPart, "application/zip"); setZip({ filename: r.package.filename, sha256: r.package.sha256 }); }
    } catch { setError({ text: "Se perdió la conexión. Es posible que la entrega ya haya quedado registrada: revisa el historial y vuelve a descargar el paquete." }); }
    finally { setBusy(false); router.refresh(); }
  }
  async function verify() {
    setBusy(true); setError(null);
    try {
      const r = await verifyPhysicalAction({ id: data.id, confirmRef, serials: parsed.serials, detail: reason, confirmed });
      if (!r.ok) setError({ text: r.error, issues: r.issues }); else { setVerified(""); setReason(""); setConfirmRef(""); setConfirmed(false); }
      router.refresh();
    } catch { setError({ text: "Se perdió la conexión. Comprueba qué unidades siguen retenidas antes de repetir." }); router.refresh(); } finally { setBusy(false); }
  }
  async function cancel() {
    setBusy(true); setError(null);
    try {
      const r = await cancelOrderAction({ id: data.id, confirmRef, reason, confirmed, handedOff });
      if (!r.ok) { setError({ text: r.error, issues: r.issues }); router.refresh(); } else { setReason(""); setConfirmRef(""); setConfirmed(false); router.refresh(); }
    } catch { setError({ text: "Se perdió la conexión. Se actualizó la página: comprueba el estado de la orden antes de repetir." }); router.refresh(); } finally { setBusy(false); }
  }

  return <div className="space-y-5">
    {cancelled && <div role="alert" className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900 dark:bg-red-950/40 dark:text-red-100">
      <p className="font-black">{CANCELLED_MARK}</p>
      <p className="mt-1">Cancelada el {chileDateTime(data.cancelledAt!)}. Motivo: {data.cancelReason}</p>
      <p className="mt-1">{!held.length ? "Sus unidades quedaron libres para otra orden." : `La orden ya se había entregado al proveedor. Unidades retenidas hasta verificar si sus piezas existen: ${compressSerials(held)}.`}</p>
      {order && free.length > 0 && <Link className={`${btnPrimary} mt-3`} href={`/superadmin/produccion/lotes/${data.batchId}/orden?reemplaza=${data.id}&sel=${encodeURIComponent(compressSerials(free).replace(/ /g, ""))}`}>Preparar orden de reemplazo ({free.length})</Link>}
    </div>}
    {order?.demo && <p role="note" className="rounded-xl border-2 border-red-400 bg-red-50 p-3 text-sm font-black text-red-800 dark:bg-red-950/40 dark:text-red-200">{DEMO_MARK} · Orden ficticia emitida fuera de producción.</p>}
    {!order && <p role="alert" className={errorBox}>La orden guardada no coincide con su huella. No se entregan archivos: revisa la base antes de usarla.</p>}

    <section className={card}>
      <h2 className={h2}>Resumen</h2>
      <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className={stat}><p className={statKey}>Estado</p><p className="mt-1"><span className={`rounded px-1.5 py-0.5 text-sm font-bold ${ORDER_STATUS[data.status].cls}`}>{ORDER_STATUS[data.status].text}</span></p></div>
        <div className={stat}><p className={statKey}>Proveedor</p><p className="font-black">{data.supplier}</p></div>
        {order && <><div className={stat}><p className={statKey}>Emitida</p><p className="font-black">{chileDateTime(order.issuedAt)}</p></div>
          <div className={stat}><p className={statKey}>Unidades · Revisión</p><p className="font-black">{order.totalUnits} · R{order.revision}</p></div></>}
      </div>
      <p className={`${statKey} mt-3`}>Huella SHA-256 de la orden</p><p className="break-all font-mono text-xs font-bold">{data.sha256}</p>
      {data.replaces && <p className="mt-2 text-sm">Reemplaza a <Link className="font-mono font-bold text-blue-700 hover:underline dark:text-blue-400" href={`/superadmin/produccion/ordenes/${data.replaces.id}`}>{data.replaces.orderRef}</Link></p>}
      {data.replacedBy.map(r => <p key={r.id} className="mt-2 text-sm">Reemplazada por <Link className="font-mono font-bold text-blue-700 hover:underline dark:text-blue-400" href={`/superadmin/produccion/ordenes/${r.id}`}>{r.orderRef}</Link></p>)}
      {order?.notes && <p className="mt-2 text-sm">Observaciones: {order.notes}</p>}
    </section>

    {order && <section className={card}>
      <h2 className={h2}>Especificaciones al emitir</h2>
      <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr>
        <th className="py-1 pr-3">SKU</th><th className="py-1 pr-3">Modelo</th><th className="py-1 pr-3">Medidas</th><th className="py-1 pr-3">Material y chip</th><th className="py-1 pr-3">QR</th><th className="py-1 pr-3">Cantidad</th><th className="py-1">Números</th></tr></thead>
        <tbody className="divide-y divide-slate-100 align-top dark:divide-slate-800">{order.skus.map(s => <tr key={s.sku}>
          <td className="py-2 pr-3 font-mono text-xs font-bold">{s.sku}</td><td className="py-2 pr-3 text-xs">{s.name}</td><td className="py-2 pr-3 text-xs">{dimensionsText(s)}</td><td className="py-2 pr-3 text-xs">{specText(s)}</td>
          <td className="py-2 pr-3 text-xs">{s.qrMm} mm</td><td className="py-2 pr-3 font-bold">{s.quantity}</td><td className="py-2 font-mono text-xs">{s.serials}</td></tr>)}</tbody></table></div>
      <p className="mt-2 text-xs text-slate-500">Plancha: {order.print.format}{order.print.format === "CUSTOM" ? ` ${order.print.customWidthMm} × ${order.print.customHeightMm} mm` : ` ${order.print.orientation === "landscape" ? "horizontal" : "vertical"}`} · separación {order.print.gapMm} mm · margen {order.print.marginMm} mm · zona de silencio {order.print.quietModules} módulos · número {order.print.labelPt} pt</p>
      {data.changes.length > 0 && <div className={warnBox}><p className="font-bold">El lote o el catálogo cambió después de emitir. La orden conserva sus datos originales:</p><ul className="mt-1 list-disc pl-4 text-xs">{data.changes.map((c, i) => <li key={i}>{c}</li>)}</ul></div>}
      <p className="mt-2 text-xs text-slate-500">Estado actual de sus unidades: {data.progress.map(p => `${PRODUCTION_STATUS[p.status] ?? p.status}: ${p.count}`).join(" · ")}</p>
    </section>}

    {order && <section className={card}>
      <h2 className={h2}>{cancelled ? "Registro histórico" : "Paquete para el proveedor"}</h2>
      {cancelled && <p className="mt-1 text-sm">Una orden cancelada no entrega planchas, CSV ni paquete de fabricación. Conserva su resumen y sus datos originales.</p>}
      <p className="mt-1 text-xs text-slate-500">Solo datos públicos. Los códigos privados de activación nunca forman parte de una orden: se guardan y se usan por separado.</p>
      {!cancelled && <p className={handedOff ? "mt-2 text-xs font-bold text-slate-600 dark:text-slate-300" : warnBox}>{handedOff ? `Entregados al proveedor desde el ${chileDateTime(data.handedOffAt!)}.` : "La primera descarga deja la orden como entregada al proveedor. Si después la cancelas, sus unidades quedarán retenidas hasta verificar las piezas."}</p>}
      {!cancelled && <>
        <button type="button" className={`${btnPrimary} mt-3`} disabled={busy} onClick={() => void downloadPackage()}>{busy ? "Preparando…" : "Descargar paquete de fabricación (ZIP)"}</button>
        <p className="mt-2 text-xs text-slate-500">Incluye instrucciones, orden PDF, planchas por modelo, CSV de unidades, especificaciones y manifiesto de integridad.</p>
        {zip && <div role="status" className="mt-3 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-950 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-100"><p className="font-bold">Paquete descargado: {zip.filename}</p>
          <p className="mt-1 text-xs">Informa esta huella SHA-256 al proveedor por otro medio, para que compruebe el archivo:</p><p className="break-all font-mono text-xs font-bold">{zip.sha256}</p></div>}
        <p className={`${statKey} mt-5`}>Archivos sueltos</p>
      </>}
      {cancelled ? <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnGhost} disabled={busy} onClick={() => void download("pdf")}>Descargar resumen PDF</button>
        <button type="button" className={btnGhost} disabled={busy} onClick={() => void download("json")}>Descargar JSON</button>
      </div> : <div className="mt-2 flex flex-wrap items-end gap-2">
        <button type="button" className={btnGhost} disabled={busy} onClick={() => void download("pdf")}>Descargar PDF completo</button>
        <label className={label}>PDF de un modelo<select className={field} value={onlySku} onChange={e => setOnlySku(e.target.value)}><option value="">Elegir SKU…</option>{order.skus.map(s => <option key={s.sku} value={s.sku}>{s.sku} ({s.quantity})</option>)}</select></label>
        <button type="button" className={btnGhost} disabled={busy || !onlySku} onClick={() => void download("pdf", onlySku)}>Descargar PDF del modelo</button>
        <button type="button" className={btnGhost} disabled={busy} onClick={() => void download("json")}>Descargar JSON</button>
        <button type="button" className={btnGhost} disabled={busy} onClick={() => void download("csv")}>Descargar CSV</button>
      </div>}
    </section>}

    {cancelled && held.length > 0 && <section className={card}>
      <h2 className={h2}>Verificar piezas y liberar unidades</h2>
      <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Indica solo los números cuya pieza <b>no existe</b>: nunca se fabricó o fue destruida. Los que sí existen no se incluyen y siguen retenidos. No puede deshacerse.</p>
      <div className="mt-3 grid gap-4 md:grid-cols-2">
        <label className={label}>Números sin pieza física<input className={`${field} font-mono`} value={verified} onChange={e => setVerified(e.target.value)} placeholder="Ej.: 1-20, 35" autoComplete="off" /></label>
        <label className={label}>Escribe la referencia de la orden<input className={`${field} font-mono`} value={confirmRef} onChange={e => setConfirmRef(e.target.value)} placeholder={data.orderRef} autoComplete="off" /></label>
        <label className={`${label} md:col-span-2`}>Cómo se verificó ({CANCEL_REASON_MIN} a {CANCEL_REASON_MAX} caracteres)<textarea className={field} rows={2} maxLength={CANCEL_REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} /></label>
      </div>
      {parsed.errors.map((e, i) => <p key={i} className="mt-2 text-xs font-bold text-red-700">{e}</p>)}
      <label className="mt-3 flex items-start gap-2 text-sm font-bold"><input type="checkbox" className="mt-1" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Verifiqué que esas piezas no existen.</label>
      <button type="button" className={`${btnPrimary} mt-3`} disabled={busy || !confirmed || !parsed.serials.length || parsed.errors.length > 0 || reason.trim().length < CANCEL_REASON_MIN || confirmRef.trim().toUpperCase() !== data.orderRef} onClick={() => void verify()}>Liberar {parsed.serials.length || ""} unidades verificadas</button>
    </section>}
    {data.physicalChecks.length > 0 && <section className={card}>
      <h2 className={h2}>Verificaciones físicas</h2>
      <ul className="mt-2 space-y-1 text-sm">{data.physicalChecks.map(c => <li key={c.id}>{chileDateTime(c.at)} · números <span className="font-mono">{c.serials}</span> sin pieza física · {c.detail}</li>)}</ul>
    </section>}

    {!cancelled && <section className={card}>
      <h2 className={h2}>Cancelar la orden</h2>
      {data.cancelBlockers.length ? <div className={warnBox}><p className="font-bold">Esta orden ya no puede cancelarse:</p><ul className="mt-1 list-disc pl-4 text-xs">{data.cancelBlockers.map((b, i) => <li key={i}>{b}</li>)}</ul></div> : <>
        <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{handedOff ? "La orden ya se entregó al proveedor: quedará cancelada en el historial y sus unidades seguirán retenidas hasta verificar si las piezas existen." : "La orden queda en el historial como cancelada y sus unidades se liberan."} No puede deshacerse.</p>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <label className={label}>Motivo ({CANCEL_REASON_MIN} a {CANCEL_REASON_MAX} caracteres)<textarea className={field} rows={2} maxLength={CANCEL_REASON_MAX} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <label className={label}>Escribe la referencia de la orden<input className={`${field} font-mono`} value={confirmRef} onChange={e => setConfirmRef(e.target.value)} placeholder={data.orderRef} autoComplete="off" /></label>
        </div>
        <label className="mt-3 flex items-start gap-2 text-sm font-bold"><input type="checkbox" className="mt-1" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />{handedOff ? "El proveedor fue avisado de detener la fabricación." : "La orden no se envió a ningún proveedor."}</label>
        <button type="button" className={`${btn} mt-3 bg-red-600 text-white hover:bg-red-500`} disabled={busy || !confirmed || reason.trim().length < CANCEL_REASON_MIN || confirmRef.trim().toUpperCase() !== data.orderRef} onClick={() => void cancel()}>Cancelar la orden</button>
      </>}
    </section>}
    {error && <div role="alert" className={errorBox}>{error.text}{!!error.issues?.length && <ul className="mt-1 list-disc pl-4 text-xs font-normal">{error.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>}</div>}

    <section className={card}>
      <h2 className={h2}>Historial</h2>
      <ul className="mt-2 space-y-1 text-sm">{data.history.map(h => <li key={h.id}>{chileDateTime(h.at)} · <b>{HISTORY[h.action] ?? h.action}</b> · {h.actor}{h.packageSha256 && <span className="block break-all font-mono text-[11px] text-slate-500">SHA-256 {h.packageSha256}</span>}</li>)}</ul>
    </section>
  </div>;
}
