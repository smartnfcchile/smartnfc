// B3.2 · Resumen del pedido (demostración). Total definitivo solo si todos los importes están definidos.
"use client";
import type { ReactNode } from "react";
import type { PricedCart } from "../../lib/cart/rules";
import styles from "./cart.module.css";

/** `quote`: presentación de cotización (C1) mientras la pasarela está apagada: sin botón de pago ni bloqueos técnicos. */
export default function OrderSummary({ cart, deliveryHint, children }: { cart: PricedCart; deliveryHint?: string; children?: ReactNode }) {
  const quote = !cart.checkoutEnabled;
  return (
    <aside className={styles.summary} aria-label={quote ? "Resumen de tu cotización" : "Resumen del pedido"}>
      <h2 className={styles.name}>{quote ? "Resumen de tu cotización" : "Resumen del pedido"}</h2>
      <ul className={styles.sumLines}>{cart.lines.map(l => (
        <li key={l.key}>
          <div className={styles.row}><span>{l.quantity} × {l.name}</span><span>{l.subtotalText}</span></div>
          {l.personalization?.labels.length ? <p className={styles.note}>{l.personalization.labels.join(" · ")}</p> : null}
          {l.discountText && <p className={styles.note}>{l.pack ? "Pack Mini" : "Descuento por volumen"}: −{l.discountText}</p>}
        </li>))}</ul>
      {/* L3 · Soportes: Local Pro se contrata aparte; la compra no lo activa ni lo cobra. */}
      {cart.lines.find(l => l.notice) && <p className={styles.note}>{cart.lines.find(l => l.notice)!.notice}</p>}
      {cart.discountText && <div className={styles.row}><span>Descuentos aplicados</span><span>−{cart.discountText}</span></div>}
      <div className={styles.row}><span>Subtotal de productos</span><span>{cart.productsSubtotalText}</span></div>
      <div className={styles.row}><span>Neto{cart.tax.base === "products" ? " (productos)" : ""}</span><span>{cart.tax.netText}</span></div>
      <div className={styles.row}><span>IVA{cart.tax.base === "products" ? " (productos)" : ""}</span><span>{cart.tax.ivaText}</span></div>
      <div className={styles.row}><span>{quote ? "Despacho" : "Entrega"}</span><span>{cart.delivery ? cart.delivery.label : deliveryHint ?? "Por elegir"}</span></div>
      {cart.delivery && <div className={styles.row}><span>Costo de entrega</span><span>{cart.delivery.costText}</span></div>}
      <div className={styles.total}><span>{quote ? "Subtotal conocido" : "Total"}</span><span>{quote ? cart.productsSubtotalText : cart.totalText ?? "Por confirmar"}</span></div>
      {quote ? <p className={styles.note}>El despacho se confirma junto con tu cotización.</p> : !cart.totalText && <p className={styles.note}>El total definitivo se informa cuando todos los importes, incluido el costo de entrega, están definidos.</p>}
      <p className={styles.note}>Precios {cart.tax.note}, calculados por SmartNFC.</p>
      {children}
      {!quote && <>
        <button type="button" className={styles.checkout} disabled={!cart.checkoutReady} aria-describedby="cart-blockers">Pagar</button>
        <ul id="cart-blockers" className={styles.blockers}>{cart.blockers.map(b => <li key={b}>{b}</li>)}</ul>
      </>}
    </aside>
  );
}
