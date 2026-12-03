// B3.1/B3.2 · Vista del carrito de demostración: cantidades, personalización confirmada y resumen calculado por el
// servidor (/api/public/cart). El navegador no calcula precios. No hay compra, pedido, pago ni datos personales.
"use client";
import Link from "next/link";
import { clearCart, removeFromCart, setCartOption, setCartQuantity, useCartItems, type StoredItem } from "./cart-store";
import { CART_MAX_QTY } from "../../lib/cart/products";
import { PERSONALIZATION } from "../../lib/cart/personalization";
import { usePricedCart } from "./usePricedCart";
import OrderSummary from "./OrderSummary";
import { cartQuoteUrl } from "../../lib/cart/quote-message";

/** Miniaturas con imágenes existentes de cada línea. */
const THUMBS: Record<StoredItem["id"], string> = {
  CARD: "/images/personas/persona-tarjeta.webp", CARD_REPLACEMENT: "/images/personas/persona-tarjeta.webp",
  PET_TAG: "/images/mascotas/mascotas-chapita.webp", PET_TAG_CUSTOM: "/images/mascotas/mascotas-chapita.webp", PET_TAG_REPLACEMENT: "/images/mascotas/mascotas-chapita.webp",
};
import styles from "./cart.module.css";

export default function CartView({ notice, quoteText }: { notice: string; quoteText: string }) {
  const items = useCartItems();
  const state = usePricedCart(items);
  const item = (id: StoredItem["id"]) => items.find(i => i.id === id);
  const qty = (id: StoredItem["id"]) => item(id)?.quantity ?? 0;
  const set = (id: StoredItem["id"], q: number) => setCartQuantity(id, Math.max(1, Math.min(CART_MAX_QTY, q)));

  return (
    <div className={styles.page}>
      <h1 className={styles.title}>Carrito de cotización</h1>
      <p className={styles.demo} role="note">{notice}</p>
      {!items.length ? (
        <div className={styles.empty}>
          <p className={styles.name}>Tu carrito está vacío.</p>
          <p className={styles.muted}>Puedes combinar tarjetas de SmartNFC Personas y chapitas de SmartNFC Mascotas.</p>
          <div className={styles.links}><Link href="/personas#precio">Ver Personas</Link><Link href="/mascotas#catalogo">Ver Mascotas</Link></div>
        </div>
      ) : (
        <div className={styles.layout}>
          <section aria-label="Productos">
            {state.kind === "error" && <p className={styles.error} role="alert">{state.message}</p>}
            <ul className={styles.lines}>
              {(state.kind === "ok" ? state.cart.lines : []).map(l => {
                const spec = PERSONALIZATION[l.id];
                return (
                  <li key={l.id} className={styles.lineItem}>
                    <div className={styles.lineHead}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- miniatura decorativa de un recurso local existente */}
                      <img src={THUMBS[l.id]} alt="" width={64} height={48} className={styles.thumb} loading="lazy" />
                      <span className={styles.name}>{l.name}<span className={`${styles.tag} ${l.line === "mascotas" ? styles.tagPet : ""}`}>{l.line === "mascotas" ? "Mascotas" : "Personas"}</span></span>
                      <span className={styles.muted}>{l.unitText} c/u · {l.charge.type === "one_time" ? "pago único" : l.charge.interval === "year" ? "cada año" : "cada mes"} · IVA incluido</span>
                    </div>
                    {l.tier && <p className={styles.note}>Descuento por volumen: tramo de {l.tier.min}{l.tier.max ? ` a ${l.tier.max}` : " o más"} unidades, precio aplicado a todas.{l.tier.next ? ` Desde ${l.tier.next.min} unidades: ${l.tier.next.unitText} c/u.` : ""}</p>}
                    {l.eligibility && <p className={styles.note}>{l.eligibility}</p>}
                    {spec && (spec.fields.length > 0 || spec.pending.length > 0) && (
                      <div className={styles.fields} role="group" aria-label={`Personalización de ${l.name}`}>
                        {spec.fields.map(f => (
                          <label key={f.key} className={styles.field}>{f.label}
                            <select value={item(l.id)?.options?.[f.key] ?? ""} onChange={e => setCartOption(l.id, f.key, e.target.value)}>
                              <option value="" disabled>Elegir</option>
                              {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                            </select>
                          </label>))}
                        {l.personalization?.missing.length ? <p className={styles.missing}>Falta elegir: {l.personalization.missing.join(", ")}.</p> : null}
                        {spec.pending.length > 0 && <p className={styles.pending}>Lo coordinamos contigo al cotizar: {spec.pending.join("; ").toLowerCase()}.</p>}
                      </div>
                    )}
                    <div className={styles.controls}>
                      <span className={styles.stepper}>
                        <button type="button" aria-label={`Quitar una unidad de ${l.name}`} disabled={qty(l.id) <= 1} onClick={() => set(l.id, qty(l.id) - 1)}>−</button>
                        <input type="number" inputMode="numeric" min={1} max={CART_MAX_QTY} aria-label={`Cantidad de ${l.name}`} value={qty(l.id)} onChange={e => set(l.id, Number.parseInt(e.target.value, 10) || 1)} />
                        <button type="button" aria-label={`Agregar una unidad de ${l.name}`} disabled={qty(l.id) >= CART_MAX_QTY} onClick={() => set(l.id, qty(l.id) + 1)}>+</button>
                      </span>
                      <button type="button" className={styles.remove} onClick={() => removeFromCart(l.id)}>Eliminar</button>
                      <span className={styles.subtotal}>{l.subtotalText}</span>
                    </div>
                    {qty(l.id) >= CART_MAX_QTY && <p className={styles.note}>{quoteText}</p>}
                  </li>
                );
              })}
            </ul>
            {state.kind === "loading" && <p className={styles.muted} role="status">Calculando…</p>}
          </section>
          {state.kind === "ok" ? (
            <OrderSummary cart={state.cart} deliveryHint={state.cart.checkoutEnabled ? "Se elige en el paso siguiente" : "Por confirmar"}>
              {state.cart.checkoutEnabled
                ? <Link href="/carrito/compra" className={styles.next}>Continuar con los datos de compra</Link>
                : <a href={cartQuoteUrl(state.cart)} target="_blank" rel="noopener noreferrer" className={styles.next}>Solicitar cotización por WhatsApp</a>}
              {!state.cart.checkoutEnabled && <p className={styles.note}>Se abrirá WhatsApp con tu cotización lista. Tú decides si enviarla; no guardamos tus datos.</p>}
              <Link href="/personas#precio" className={styles.continue}>Seguir en Personas</Link>
              <Link href="/mascotas#catalogo" className={styles.continue}>Seguir en Mascotas</Link>
              <button type="button" className={styles.remove} onClick={clearCart}>Vaciar carrito</button>
            </OrderSummary>
          ) : <aside className={styles.summary} aria-label="Resumen de tu cotización"><p className={styles.muted}>Calculando…</p></aside>}
        </div>
      )}
    </div>
  );
}
