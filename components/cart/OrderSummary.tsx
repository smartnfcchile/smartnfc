// B3.2 · Resumen del pedido (demostración). Total definitivo solo si todos los importes están definidos.
"use client";
import type { ReactNode } from "react";
import type { PricedCart } from "../../lib/cart/rules";
import styles from "./cart.module.css";

export default function OrderSummary({ cart, deliveryHint, children }: { cart: PricedCart; deliveryHint?: string; children?: ReactNode }) {
  return (
    <aside className={styles.summary} aria-label="Resumen del pedido">
      <h2 className={styles.name}>Resumen del pedido</h2>
      <ul className={styles.sumLines}>{cart.lines.map(l => (
        <li key={l.id}>
          <div className={styles.row}><span>{l.quantity} × {l.name}</span><span>{l.subtotalText}</span></div>
          {l.personalization?.labels.length ? <p className={styles.note}>{l.personalization.labels.join(" · ")}</p> : null}
          {l.discountText && <p className={styles.note}>Descuento por volumen: −{l.discountText}</p>}
        </li>))}</ul>
      {cart.discountText && <div className={styles.row}><span>Descuentos aplicados</span><span>−{cart.discountText}</span></div>}
      <div className={styles.row}><span>Subtotal de productos</span><span>{cart.productsSubtotalText}</span></div>
      <div className={styles.row}><span>Neto{cart.tax.base === "products" ? " (productos)" : ""}</span><span>{cart.tax.netText}</span></div>
      <div className={styles.row}><span>IVA{cart.tax.base === "products" ? " (productos)" : ""}</span><span>{cart.tax.ivaText}</span></div>
      <div className={styles.row}><span>Entrega</span><span>{cart.delivery ? cart.delivery.label : deliveryHint ?? "Por elegir"}</span></div>
      {cart.delivery && <div className={styles.row}><span>Costo de entrega</span><span>{cart.delivery.costText}</span></div>}
      <div className={styles.total}><span>Total</span><span>{cart.totalText ?? "Por confirmar"}</span></div>
      {!cart.totalText && <p className={styles.note}>El total definitivo se informa cuando todos los importes, incluido el costo de entrega, están definidos.</p>}
      <p className={styles.note}>Precios {cart.tax.note}, calculados por SmartNFC.</p>
      {children}
      <button type="button" className={styles.checkout} disabled aria-describedby="cart-blockers">Pagar · no disponible</button>
      <ul id="cart-blockers" className={styles.blockers}>{cart.blockers.map(b => <li key={b}>{b}</li>)}</ul>
    </aside>
  );
}
