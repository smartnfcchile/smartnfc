// D1 · Enlace privado y temporal del pedido: el cliente revisa productos, despacho y total, y acepta el total definitivo.
// Sin sesión: solo quien tiene el enlace (token HMAC) ve el pedido; un enlace inválido responde 404 sin revelar nada.
// No se cobra nada aquí: el pago se integrará en C3b y deberá respetar chargeBlockers.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SiteShell from "../../../components/site/SiteShell";
import { ordersEnabled } from "../../../lib/orders/rules";
import { orderForReview } from "../../../lib/orders/delivery-service";
import { deliveryLabel, totalStage } from "../../../lib/orders/delivery";
import { cartLabel, cartEnabled } from "../../../lib/cart/rules";
import { isCartProductId } from "../../../lib/cart/products";
import { formatCLP } from "../../../lib/commercial/public-offers";
import { acceptTotalAction } from "./actions";
import styles from "../../../components/cart/cart.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tu pedido · SmartNFC", robots: { index: false, follow: false }, referrer: "no-referrer" };

// Hora en formato 24 h: evita «a. m.» y el doble punto al final de una oración.
const date = (d: Date) => new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "America/Santiago" }).format(d).replace(",", " a las");

export default async function PedidoPrivadoPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ t?: string; ok?: string; error?: string }> }) {
  if (!ordersEnabled() || !cartEnabled()) notFound();
  const [{ number }, q] = await Promise.all([params, searchParams]);
  const r = await orderForReview(decodeURIComponent(number), q.t);
  if (!r) notFound();
  if (r.link === "expired") return (
    <SiteShell><div className={styles.page}><h1 className={styles.title}>Enlace vencido</h1>
      <div className={styles.empty}><p>Este enlace privado ya no está vigente. Pide a SmartNFC un enlace nuevo por WhatsApp.</p></div></div></SiteShell>);
  const o = r.order;
  const stage = totalStage(o);
  const details = (o.deliveryDetails ?? {}) as { location?: string | null; hours?: string | null; leadTime?: string | null };
  const shipping = o.shippingCostClp === null ? (o.deliveryMode === "shipping" ? "Por cotizar" : "Por definir") : o.shippingCostClp === 0 ? "Gratis" : formatCLP(o.shippingCostClp);
  return (
    <SiteShell>
      <div className={styles.page}>
        <h1 className={styles.title}>Pedido {o.number}</h1>
        <p className={styles.muted}>Recibido el {date(o.createdAt)}{o.fictitious ? " · pedido de demostración con datos ficticios" : ""}. Este enlace es privado: no lo compartas.</p>
        {q.ok && <p className={styles.note} role="status">Listo: registramos tu aceptación del total.</p>}
        {q.error && <p className={styles.error} role="alert">{q.error.slice(0, 300)}</p>}
        <div className={styles.empty} style={{ textAlign: "left", justifyItems: "stretch" }}>
          <ul className={styles.sumLines}>
            {o.lines.map((l, i) => <li key={i} className={styles.row}><span>{l.quantity} × {isCartProductId(l.productId) ? cartLabel(l.productId) : l.productId}</span><span>{formatCLP(l.subtotalClp)}</span></li>)}
          </ul>
          <div className={styles.row}><span>Productos</span><span>{formatCLP(o.productsSubtotalClp)}</span></div>
          {o.discountClp > 0 && <div className={styles.row}><span>Descuentos incluidos</span><span>−{formatCLP(o.discountClp)}</span></div>}
          <div className={styles.row}><span>{deliveryLabel(o.deliveryMode)}{o.deliveryCarrier ? ` · ${o.deliveryCarrier}` : ""}</span><span>{shipping}</span></div>
          {o.deliveryMode === "pickup" && details.location && <p className={styles.note}>Retiro en {details.location}{details.hours ? ` · ${details.hours}` : ""}.</p>}
          {o.deliveryMode === "local" && details.leadTime && <p className={styles.note}>Plazo: {details.leadTime}.</p>}
          <div className={styles.row}><b>Total (IVA incluido)</b><b>{o.totalClp === null ? "Pendiente" : formatCLP(o.totalClp)}</b></div>
        </div>
        <div className={styles.pending} style={{ marginTop: 14 }}>
          {stage === "awaiting_quote" && <p>SmartNFC está cotizando tu despacho. Cuando esté listo, este mismo enlace mostrará el total definitivo para que lo aceptes.</p>}
          {stage === "expired" && <p>La cotización del despacho venció. SmartNFC debe cotizar de nuevo antes de continuar.</p>}
          {stage === "closed" && <p>Este pedido fue cancelado.</p>}
          {stage === "paid" && <p>El pago de este pedido ya fue registrado.</p>}
          {stage === "accepted" && <p>Aceptaste este total el {date(o.totalAcceptedAt!)}. SmartNFC te indicará cómo pagar. Si el total cambia, tendrás que aceptarlo de nuevo.</p>}
          {stage === "to_accept" && <form action={acceptTotalAction} style={{ display: "grid", gap: 10 }}>
            <input type="hidden" name="number" value={o.number} /><input type="hidden" name="t" value={q.t} />
            <input type="hidden" name="version" value={o.totalVersion} /><input type="hidden" name="total" value={o.totalClp ?? ""} />
            <p>Revisa el detalle. Al aceptar confirmas el total definitivo de <b>{formatCLP(o.totalClp!)}</b>{o.quoteExpiresAt ? `, cotización vigente hasta el ${date(o.quoteExpiresAt)}` : ""}. Aceptar no realiza ningún pago.</p>
            <button type="submit" className={styles.next}>Acepto el total de {formatCLP(o.totalClp!)}</button>
          </form>}
        </div>
        <p className={styles.muted} style={{ marginTop: 12 }}>Los pagos en línea aún no están habilitados: no se ha cobrado nada.</p>
      </div>
    </SiteShell>
  );
}
