// C3a · SUPERADMIN › Pedido: comprador, entrega, precios, diseños (mismo dibujador que Studio y el PDF), originales,
// revisión humana del diseño, estados comercial / pago / fabricación, bloqueos de fabricación e historial.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireSuperadminPage } from "../../access";
import CardArt from "../../../../components/physical-card/CardArt";
import { blockersOf, getOrder, storageSummary } from "../../../../lib/orders/service";
import {
  DESIGN_REVIEW_LABELS, ORDER_STATUS_LABELS, PAYMENT_STATUS_LABELS, PRODUCTION_STATUS_LABELS, canChangeOrderStatus, canChangeProduction, ordersEnabled,
  type LineDiagnostics, type OrderStatus, type ProductionStatus,
} from "../../../../lib/orders/rules";
import { choiceFromOptions, isCustomDesign, sanitizeStudioDesign, studioSides, templateOf } from "../../../../lib/physical-card/public-design";
import { formatCLP } from "../../../../lib/commercial/public-offers";
import { LOCAL_FORMATS, localTemplateOf, renderLocalSvg } from "../../../../lib/physical-local/design";
import { isLocalProduct, localDraftOf, sanitizeLocalLineDesign } from "../../../../lib/physical-local/order";
import { cartLabel } from "../../../../lib/cart/rules";
import type { CartProductId } from "../../../../lib/cart/products";
import { acceptResolutionAction, carrierAction, designReviewAction, orderStatusAction, productionAction, reviewLinkAction, shippingQuoteAction } from "../actions";
import { chargeBlockers, deliveryLabel, totalStage } from "../../../../lib/orders/delivery";
import { reviewLinkOf } from "../../../../lib/orders/delivery-service";
import { Chip } from "../ui";

export const dynamic = "force-dynamic";
const fmt = new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santiago" });
const box = "rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3";
const btn = "rounded-xl px-3 py-2 text-sm font-bold disabled:opacity-40";
const KIND_LABEL: Record<string, string> = { logo: "Logo", photo: "Foto", art: "Gráfica (diseño propio)" };
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);

export default async function PedidoPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requireSuperadminPage();
  if (!ordersEnabled()) notFound();
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const o = /^[a-z0-9]{10,40}$/i.test(id) ? await getOrder(id) : null;
  if (!o) notFound();
  const blockers = blockersOf(o);
  const sum = await storageSummary(o.id);
  const urls = Object.fromEntries(o.assets.filter(a => a.status === "RECEIVED").map(a => [a.ref, `/api/superadmin/orders/assets/${a.id}`]));
  const addr = o.shippingAddress as Record<string, string> | null, inv = o.invoice as Record<string, string> | null;
  const nextStatuses = (["CONFIRMED", "COMPLETED", "CANCELLED"] as OrderStatus[]).filter(s => canChangeOrderStatus(o.status, s));
  const nextProd = (["IN_PRODUCTION", "READY", "SHIPPED", "DELIVERED"] as ProductionStatus[]).filter(s => canChangeProduction(o.productionStatus, s));
  return (
    <div className="space-y-6">
      <div>
        <Link href="/superadmin/pedidos" className="text-sm text-blue-600">← Pedidos</Link>
        <h1 className="text-2xl font-black font-mono">{o.number}</h1>
        <p className="text-sm text-slate-500">Recibido {fmt.format(o.createdAt)} · se conserva hasta {fmt.format(o.retainUntil)} · consentimiento {o.consentVersion}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Chip tone={o.status === "CANCELLED" ? "red" : o.status === "RECEIVED" ? "amber" : "blue"}>Comercial: {ORDER_STATUS_LABELS[o.status]}</Chip>
          <Chip tone={o.paymentStatus === "PAID" ? "green" : "slate"}>{PAYMENT_STATUS_LABELS[o.paymentStatus]}</Chip>
          <Chip tone="slate">Fabricación: {PRODUCTION_STATUS_LABELS[o.productionStatus]}</Chip>
          {o.fictitious && <Chip tone="amber">Dato ficticio</Chip>}
        </div>
      </div>
      {sp.error && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-200">{sp.error}</p>}
      {sp.ok && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 p-3 text-sm text-emerald-800 dark:text-emerald-200">Cambio guardado.</p>}

      <section className={box}>
        <h2 className="font-black">Acciones</h2>
        <div className="flex flex-wrap gap-2 items-end">
          {nextStatuses.map(s => (
            <form key={s} action={orderStatusAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="status" value={s} />
              <button className={`${btn} ${s === "CANCELLED" ? "bg-red-50 text-red-700 border border-red-200" : "bg-blue-600 text-white"}`}>{s === "CONFIRMED" ? "Confirmar pedido (sin pago)" : s === "COMPLETED" ? "Marcar completado" : "Cancelar pedido"}</button>
            </form>))}
          {nextProd.map(s => (
            <form key={s} action={productionAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="production" value={s} />
              <button className={`${btn} bg-slate-900 text-white dark:bg-white dark:text-slate-900`} disabled={s === "IN_PRODUCTION" && blockers.length > 0} title={s === "IN_PRODUCTION" && blockers.length ? "Bloqueado: ver motivos" : undefined}>{s === "IN_PRODUCTION" ? "Iniciar fabricación" : `Fabricación: ${PRODUCTION_STATUS_LABELS[s]}`}</button>
            </form>))}
        </div>
        <p className="text-xs text-slate-500">El pago se registra con la pasarela (C3b). Confirmar el pedido no lo marca como pagado.</p>
        {o.productionStatus === "NOT_STARTED" && (blockers.length ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 p-3 text-sm">
            <p className="font-bold text-amber-900 dark:text-amber-200">Fabricación bloqueada</p>
            <ul className="list-disc pl-5 text-amber-900 dark:text-amber-100">{blockers.map(b => <li key={b}>{b}</li>)}</ul>
          </div>) : <p className="text-sm text-emerald-700">Sin bloqueos: se puede iniciar la fabricación.</p>)}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className={box}>
          <h2 className="font-black">Comprador</h2>
          <p>{o.buyerName}<span className="block text-sm text-slate-500">{o.buyerEmail} · {o.buyerPhone}</span></p>
          <p className="text-sm"><b>Entrega:</b> {deliveryLabel(o.deliveryMode)}{addr ? ` · ${addr.street} ${addr.number}${addr.unit ? `, ${addr.unit}` : ""}, ${addr.commune}, ${addr.region}` : ""}</p>
          <p className="text-sm"><b>Documento:</b> {o.documentType === "factura" ? `Factura · ${inv?.rut} · ${inv?.businessName} · ${inv?.activity} · ${inv?.address}` : "Boleta"}</p>
        </section>
        <section className={box}>
          <h2 className="font-black">Precios (calculados por el servidor al recibir)</h2>
          <table className="w-full text-sm"><tbody>
            {o.lines.map(l => <tr key={l.id}><td className="py-1">{cartLabel(l.productId as CartProductId)} × {l.quantity}</td><td className="py-1 text-right">{formatCLP(l.unitClp)} c/u</td><td className="py-1 text-right font-bold">{formatCLP(l.subtotalClp)}</td></tr>)}
            <tr className="border-t"><td className="py-1">Subtotal productos</td><td /><td className="py-1 text-right font-bold">{formatCLP(o.productsSubtotalClp)}</td></tr>
            {o.discountClp > 0 && <tr><td className="py-1">{o.lines.some(l => l.productId === "LOCAL_MINI") ? "Descuentos (volumen y packs Mini)" : "Descuentos por volumen"}</td><td /><td className="py-1 text-right text-emerald-700">−{formatCLP(o.discountClp)}</td></tr>}
            <tr><td className="py-1">Despacho</td><td /><td className="py-1 text-right">{o.shippingCostClp === null ? (o.deliveryMode === "shipping" ? "Por cotizar" : "Por definir") : o.shippingCostClp === 0 ? "Gratis" : formatCLP(o.shippingCostClp)}</td></tr>
            <tr className="border-t"><td className="py-1 font-bold">Total</td><td /><td className="py-1 text-right font-black">{o.totalClp === null ? "Pendiente (despacho por definir)" : formatCLP(o.totalClp)}</td></tr>
          </tbody></table>
          <p className="text-xs text-slate-500">IVA incluido.</p>
        </section>
      </div>

      {(() => {
        // D1 · Despacho y total definitivo: cotización, transportista, enlace privado y bloqueos de cobro.
        const stage = totalStage(o), charge = chargeBlockers(o);
        const link = reviewLinkOf(o);
        const abs = link ? `${process.env.NEXT_PUBLIC_APP_URL ?? ""}${link.path}` : "";
        const phone = o.buyerPhone.replace(/\D/g, "");
        const msg = `Hola ${o.buyerName.split(" ")[0]}, este es el enlace privado de tu pedido SmartNFC ${o.number} para revisar y aceptar el total definitivo: ${abs}`;
        const editable = o.paymentStatus === "PENDING" && (o.status === "RECEIVED" || o.status === "CONFIRMED");
        const STAGE = { closed: "Pedido cancelado", paid: "Pago registrado: total bloqueado", awaiting_quote: "Falta cotizar el despacho", expired: "Cotización vencida", to_accept: "Esperando aceptación del cliente", accepted: "Total aceptado por el cliente" } as const;
        const inp = "rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm";
        return (
          <section className={box}>
            <div className="flex flex-wrap items-center gap-2"><h2 className="font-black">Despacho y total definitivo</h2>
              <Chip tone={stage === "accepted" ? "green" : stage === "expired" || stage === "closed" ? "red" : "amber"}>{STAGE[stage]}</Chip>
              <Link href="/superadmin/pedidos/despacho" className="text-xs text-blue-600">Configurar despacho y retiro</Link></div>
            <p className="text-sm">{deliveryLabel(o.deliveryMode)}{o.deliveryCarrier ? ` · Transportista: ${o.deliveryCarrier}` : ""} · Total versión {o.totalVersion}{o.totalAcceptedAt ? ` · aceptado ${fmt.format(o.totalAcceptedAt)} (${formatCLP(o.totalAcceptedClp ?? 0)}, versión ${o.totalAcceptedVersion})` : ""}{o.quoteExpiresAt ? ` · cotización vigente hasta ${fmt.format(o.quoteExpiresAt)}` : ""}</p>
            {o.deliveryMode === "shipping" && editable && <form action={shippingQuoteAction} className="flex flex-wrap gap-2 items-end">
              <input type="hidden" name="id" value={o.id} /><input type="hidden" name="version" value={o.totalVersion} />
              <label className="grid text-xs gap-1">Costo de despacho (CLP, IVA incluido)<input name="cost" required inputMode="numeric" defaultValue={o.shippingCostClp ?? ""} className={inp} /></label>
              <label className="grid text-xs gap-1">Transportista<input name="carrier" maxLength={80} defaultValue={o.deliveryCarrier ?? ""} className={inp} /></label>
              <button className={`${btn} bg-blue-600 text-white`}>{o.shippingCostClp === null ? "Asignar costo y calcular total" : "Cambiar cotización (requiere nueva aceptación)"}</button>
            </form>}
            {o.deliveryMode !== "shipping" && o.status !== "CANCELLED" && <form action={carrierAction} className="flex flex-wrap gap-2 items-end">
              <input type="hidden" name="id" value={o.id} />
              <label className="grid text-xs gap-1">Transportista (opcional)<input name="carrier" maxLength={80} defaultValue={o.deliveryCarrier ?? ""} className={inp} /></label>
              <button className={`${btn} border border-slate-300`}>Guardar transportista</button>
            </form>}
            {!editable && o.status !== "CANCELLED" && <p className="text-xs text-slate-500">El pago ya fue registrado o el pedido está cerrado: el total no se puede modificar.</p>}
            {!link && o.reviewNonce && o.status !== "CANCELLED" && <p role="alert" className="rounded-xl border border-red-300 bg-red-50 dark:bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-200"><b>Falta configurar el secreto de enlaces privados</b> (ORDER_LINK_SECRET o NEXTAUTH_SECRET). El pedido está guardado, pero no se puede generar su enlace: el cliente no puede aceptar el total y el cobro queda bloqueado.</p>}
            {link && o.status !== "CANCELLED" && <div className="rounded-xl bg-slate-50 dark:bg-slate-800/40 p-3 text-sm space-y-1">
              <p><b>Enlace privado del cliente</b> (vence {link.expiresAt ? fmt.format(link.expiresAt) : "—"}). No se envía automáticamente.</p>
              <p className="font-mono text-xs break-all">{abs}</p>
              <div className="flex flex-wrap gap-2">
                {phone && <a className={`${btn} bg-emerald-600 text-white`} target="_blank" rel="noopener noreferrer" href={`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`}>Abrir WhatsApp para compartir</a>}
                <form action={reviewLinkAction}><input type="hidden" name="id" value={o.id} /><button className={`${btn} border border-slate-300`}>Regenerar enlace (invalida el anterior)</button></form>
              </div>
            </div>}
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-500/10 p-3 text-sm">
              <p className="font-bold text-amber-900 dark:text-amber-200">Cobro bloqueado (chargeBlockers)</p>
              <ul className="list-disc pl-5 text-amber-900 dark:text-amber-100">{charge.map(b => <li key={b}>{b}</li>)}</ul>
            </div>
          </section>);
      })()}

      {o.lines.map((l, i) => {
        // L3 · Soporte de acrílico: mismo dibujador que Studio Local, con guías de fabricación y QR de muestra.
        if (isLocalProduct(l.productId)) {
          const ld = sanitizeLocalLineDesign(l.design);
          const d = l.diagnostics as unknown as LineDiagnostics;
          const draft = ld ? localDraftOf(l.productId, l.options as Record<string, string>, ld) : null;
          const view = (guides: boolean) => draft ? renderLocalSvg(draft, { qrValue: "https://smartnfc.cl", sample: true, urls, view: guides ? "bleed" : "trim", guides, idPrefix: `a${i}${guides ? "g" : "t"}` }).replace("<svg ", '<svg width="100%" height="100%" ') : "";
          const f = LOCAL_FORMATS[l.productId];
          return (
            <section key={l.id} className={box}>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-black">{i + 1}. {cartLabel(l.productId as CartProductId)} × {l.quantity}</h2>
                {draft && <span className="text-sm text-slate-500">{f.sizeLabel} · {draft.orientation === "horizontal" ? "horizontal" : "vertical"} · Plantilla {localTemplateOf(draft.plantilla).name}</span>}
                <Chip tone={l.designReview === "APPROVED" ? "green" : l.designReview === "CHANGES_REQUESTED" ? "red" : l.designReview === "PENDING" ? "amber" : "slate"}>{DESIGN_REVIEW_LABELS[l.designReview]}</Chip>
              </div>
              {draft ? <div className="grid gap-3 md:grid-cols-2 max-w-3xl items-start">
                {([false, true] as const).map(g => <figure key={String(g)} className="m-0"><figcaption className="text-xs text-slate-500 mb-1">{g ? "Guías: corte, seguridad, QR y NFC (provisionales)" : "Vista final · QR de muestra"}</figcaption><div className="rounded overflow-hidden shadow" style={{ lineHeight: 0 }} dangerouslySetInnerHTML={{ __html: view(g) }} /></figure>)}
              </div> : <p className="text-sm text-amber-700">Sin diseño de Studio Local: coordinar con el cliente.</p>}
              {draft && <p className="text-xs text-slate-500">Generar bajo demanda (no se guardan): {(["pdf", "svg", "png"] as const).map(fm => <a key={fm} className="text-blue-600 mr-2" href={`/api/superadmin/orders/lines/${l.id}/export?format=${fm}`}>{fm.toUpperCase()}</a>)}{blockers.length > 0 && " · con QR de muestra mientras existan bloqueos."}</p>}
              <p className="text-xs text-slate-500">Local Pro se contrata por separado: este pedido no activa ninguna suscripción. El Punto Inteligente NFC/QR definitivo se crea o vincula después del pago.</p>
              {(d.overflow.length > 0 || d.findings.length > 0) && <ul className="text-sm list-disc pl-5 text-amber-800 dark:text-amber-200">
                {d.overflow.length > 0 && <li>Textos recortados: {d.overflow.join(", ")}.</li>}
                {d.findings.map(x => <li key={x}>{x}</li>)}
              </ul>}
              {l.designReview !== "NOT_REQUIRED" && o.productionStatus === "NOT_STARTED" && o.status !== "CANCELLED" && <form action={designReviewAction} className="flex flex-wrap gap-2 items-end">
                <input type="hidden" name="id" value={o.id} /><input type="hidden" name="lineId" value={l.id} />
                <label className="grid text-xs gap-1">Observación (opcional)<input name="note" maxLength={500} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm" /></label>
                <button name="decision" value="APPROVED" className={`${btn} bg-emerald-600 text-white`}>Aprobar diseño (revisión humana)</button>
                <button name="decision" value="CHANGES_REQUESTED" className={`${btn} border border-red-200 text-red-700`}>Solicitar cambios</button>
              </form>}
            </section>);
        }
        const design = sanitizeStudioDesign(l.design);
        const d = l.diagnostics as unknown as LineDiagnostics;
        const plantilla = choiceFromOptions(l.options as Record<string, string>).plantilla;
        const sides = design ? studioSides(plantilla, design, urls) : null;
        const custom = design ? isCustomDesign(plantilla, design) : false;
        return (
          <section key={l.id} className={box}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-black">{i + 1}. {cartLabel(l.productId as CartProductId)} × {l.quantity}</h2>
              {design && <span className="text-sm text-slate-500">{custom ? "Diseño propio" : `Plantilla ${templateOf(plantilla).name}`}</span>}
              <Chip tone={l.designReview === "APPROVED" ? "green" : l.designReview === "CHANGES_REQUESTED" ? "red" : l.designReview === "PENDING" ? "amber" : "slate"}>{DESIGN_REVIEW_LABELS[l.designReview]}</Chip>
            </div>
            {sides ? <div className="grid gap-3 md:grid-cols-2 max-w-3xl">
              <CardArt side={sides.front} qrValue="https://smartnfc.cl" sample label="Frente" view={custom ? "bleed" : "trim"} guides={custom} />
              <CardArt side={sides.back} qrValue="https://smartnfc.cl" sample label="Reverso · QR de muestra" view={custom ? "bleed" : "trim"} guides={custom} />
            </div> : l.designReview !== "NOT_REQUIRED" && <p className="text-sm text-amber-700">Sin diseño de Studio: coordinar con el cliente.</p>}
            {sides && <p className="text-xs text-slate-500">Generar bajo demanda (no se guardan): {(["front", "back"] as const).map(f => (["pdf", "svg", "png"] as const).map(fm => <a key={f + fm} className="text-blue-600 mr-2" href={`/api/superadmin/orders/lines/${l.id}/export?format=${fm}&side=${f}`}>{f === "front" ? "Frente" : "Reverso"} {fm.toUpperCase()}</a>))}{blockers.length > 0 && " · con QR de muestra mientras haya bloqueos"}</p>}
            {(d.overflow.length > 0 || d.findings.length > 0) && <ul className="text-sm list-disc pl-5 text-amber-800 dark:text-amber-200">
              {d.overflow.length > 0 && <li>Textos recortados: {d.overflow.join(", ")}.</li>}
              {d.findings.map(f => <li key={f}>{f}</li>)}
            </ul>}
            {l.designReview !== "NOT_REQUIRED" && o.productionStatus === "NOT_STARTED" && o.status !== "CANCELLED" && <form action={designReviewAction} className="flex flex-wrap gap-2 items-end">
              <input type="hidden" name="id" value={o.id} /><input type="hidden" name="lineId" value={l.id} />
              <label className="grid text-xs gap-1">Observación (opcional)<input name="note" maxLength={500} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm" /></label>
              <button name="decision" value="APPROVED" className={`${btn} bg-emerald-600 text-white`}>Aprobar diseño (revisión humana)</button>
              <button name="decision" value="CHANGES_REQUESTED" className={`${btn} border border-red-200 text-red-700`}>Solicitar cambios</button>
            </form>}
          </section>);
      })}

      <section className={box}>
        <h2 className="font-black">Imágenes de producción</h2>
        {sum.files > 0 && <p className="text-sm">{sum.files} archivo{sum.files === 1 ? "" : "s"} guardado{sum.files === 1 ? "" : "s"} para {sum.uses} uso{sum.uses === 1 ? "" : "s"}: <b>{kb(sum.originalBytes)} → {kb(sum.storedBytes)}</b> (ahorro {sum.savedPct} %). Un archivo compartido entre tarjetas se guarda una vez.</p>}
        {o.assets.length === 0 ? <p className="text-sm text-slate-500">Este pedido no incluye imágenes.</p> : <ul className="text-sm space-y-3">
          {o.assets.map(a => <li key={a.id} className="flex flex-wrap gap-2 items-center">
            <Chip tone={a.status === "RECEIVED" ? "green" : "red"}>{a.status === "RECEIVED" ? "Recibido" : "Falta"}</Chip>
            <span className="font-medium">{KIND_LABEL[a.kind] ?? a.kind}</span>
            <span>Original {a.width} × {a.height} px{a.originalBytes ? ` · ${kb(a.originalBytes)}` : ""}</span>
            {a.status === "RECEIVED" && <span>→ guardado {a.storedWidth ?? a.width} × {a.storedHeight ?? a.height} px · {kb(a.bytes ?? 0)} · {a.mimeType === "image/png" ? "PNG" : "JPG"} · {a.variant === "original" ? "original conservado" : "optimizado"}{a.originalBytes && a.bytes ? ` · ahorro ${Math.max(0, Math.round((1 - a.bytes / a.originalBytes) * 100))} %` : ""}</span>}
            {a.effectiveDpi != null && <Chip tone={a.lowResolution && !a.resolutionAcceptedAt ? "red" : "slate"}>{a.effectiveDpi} ppp efectivos</Chip>}
            {a.lowResolution && (a.resolutionAcceptedAt ? <Chip tone="amber">Resolución aceptada en revisión</Chip> : o.productionStatus === "NOT_STARTED" && o.status !== "CANCELLED" && <form action={acceptResolutionAction}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="assetId" value={a.id} /><button className={`${btn} border border-amber-300 text-amber-800`}>Aceptar resolución (revisión humana)</button></form>)}
            {a.sha256 && <code className="text-xs text-slate-500">SHA-256 {a.sha256.slice(0, 12)}…</code>}
            {a.status === "RECEIVED" && <a className="text-blue-600" href={`/api/superadmin/orders/assets/${a.id}?descargar=1`}>Descargar</a>}
          </li>)}
        </ul>}
      </section>

      <section className={box}>
        <h2 className="font-black">Historial</h2>
        <ul className="text-sm space-y-1">{o.events.map(e => <li key={e.id}><span className="text-slate-500">{fmt.format(e.createdAt)}</span> · {e.kind}{e.toValue ? `: ${e.fromValue ? `${e.fromValue} → ` : ""}${e.toValue}` : ""}{e.note ? ` · «${e.note}»` : ""}</li>)}</ul>
      </section>
    </div>
  );
}
