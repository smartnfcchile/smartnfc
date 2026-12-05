// B3.1/B3.2 · Carrito: cantidades, personalización confirmada y resumen calculado por el servidor (/api/public/cart).
// El navegador no calcula precios. No hay compra, pedido, pago ni datos personales.
// C2b.2 · Líneas independientes (`key`): varias tarjetas con diseños distintos, duplicar, editar y quitar por línea.
//   El tramo por volumen lo calcula el servidor con el total de tarjetas. Las imágenes se leen del navegador (IndexedDB).
// C1.2 · Presentación comercial de cotización mientras la pasarela está apagada: tarjetas de producto, resumen azul marino
// y «Cotizar por WhatsApp» (el cliente decide si envía el mensaje). Con la pasarela encendida se usa el resumen de compra.
"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CopyPlus, Headset, PencilLine, Plus, ShieldCheck, Trash2, Truck } from "lucide-react";
import { STORAGE_ERROR, clearCart, duplicateLine, remainingFor, removeFromCart, setCartOption, setCartQuantity, useCartItems, useCartStorageFailed, type StoredItem } from "./cart-store";
import { designImageIds, previewUrls, pruneUnusedImages } from "../studio/image-store";
import CardArt from "../physical-card/CardArt";
import { CART_MAX_QTY } from "../../lib/cart/products";
import { PERSONALIZATION } from "../../lib/cart/personalization";
import { STUDIO_TEXT_FIELDS, choiceFromOptions, isStudioProduct, studioImagesSummary, studioSides, studioStyleSummary } from "../../lib/physical-card/public-design";
import type { CartDesigns } from "../../lib/cart/quote-message";
import type { PricedCart } from "../../lib/cart/rules";
import { usePricedCart } from "./usePricedCart";
import OrderSummary from "./OrderSummary";
import { cartQuoteUrl } from "../../lib/cart/quote-message";
import { WhatsAppIcon } from "../local/public/brand-icons";
import { LOCAL_FORMATS, localImageIds, localTemplateOf, renderLocalSvg } from "../../lib/physical-local/design";
import { isLocalProduct, localDraftOf } from "../../lib/physical-local/order";
import styles from "./cart.module.css";

/** Miniaturas con imágenes existentes de cada línea. */
const THUMBS: Record<StoredItem["id"], string> = {
  CARD: "/images/personas/persona-tarjeta.webp", CARD_REPLACEMENT: "/images/personas/persona-tarjeta.webp",
  PET_TAG: "/images/mascotas/mascotas-chapita.webp", PET_TAG_CUSTOM: "/images/mascotas/mascotas-chapita.webp", PET_TAG_REPLACEMENT: "/images/mascotas/mascotas-chapita.webp",
  LOCAL_MINI: "/images/locales/soporte-mini.webp", LOCAL_STANDARD: "/images/locales/soporte-standard.webp", LOCAL_XL: "/images/locales/soporte-xl.webp",
};
/** Texto breve para lo que se coordina con el cliente (sin prometer opciones de fabricación no confirmadas). */
const COORDINATED: Partial<Record<StoredItem["id"], string>> = {
  CARD: "Coordinamos los detalles de tu diseño contigo",
  PET_TAG_CUSTOM: "Personalización coordinada al cotizar",
};
const firstSentence = (t: string) => t.split(". ")[0].replace(/\.$/, "") + ".";

export default function CartView({ notice, quoteText }: { notice: string; quoteText: string }) {
  const items = useCartItems();
  const storageFailed = useCartStorageFailed();
  const state = usePricedCart(items);
  const [editing, setEditing] = useState<string | null>(null);
  const [lineError, setLineError] = useState("");
  const item = (key: string) => items.find(i => i.key === key);
  const qty = (key: string) => item(key)?.quantity ?? 0;
  const maxFor = (key: string) => { const it = item(key); return it ? Math.min(CART_MAX_QTY, remainingFor(items, it.id, key)) : CART_MAX_QTY; };
  const set = (key: string, q: number) => setCartQuantity(key, Math.max(1, Math.min(maxFor(key), q)));
  const remove = (key: string) => { removeFromCart(key); setTimeout(() => pruneUnusedImages(), 0); };
  const duplicate = (key: string) => { const r = duplicateLine(key); setLineError(r.ok ? "" : r.error); };
  // Miniatura real de cada tarjeta diseñada (copias optimizadas guardadas en este navegador).
  const ids = useMemo(() => [...new Set(items.flatMap(i => [...designImageIds(i.design), ...localImageIds(i.local)]))].sort().join(","), [items]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => { if (!ids) return; let alive = true; previewUrls(ids.split(",")).then(r => { if (alive) setUrls(r.urls); }).catch(() => {}); return () => { alive = false; }; }, [ids]);
  const cardFront = (it?: StoredItem) => (it && isStudioProduct(it.id) && (it.design || it.options?.plantilla) ? studioSides(choiceFromOptions(it.options).plantilla, it.design ?? { name: "", position: "", company: "" }, urls).front : null);
  const hasCards = items.some(i => isStudioProduct(i.id));
  const hasLocal = items.some(i => isLocalProduct(i.id));
  // L3 · Miniatura real del soporte de acrílico (mismo dibujador que Studio Local; QR de muestra).
  const localArt = (it?: StoredItem) => (it && isLocalProduct(it.id) && it.local ? renderLocalSvg(localDraftOf(it.id, it.options, it.local), { qrValue: "https://www.smartnfc.cl", sample: true, urls, idPrefix: `c${it.key}` }).replace("<svg ", '<svg width="100%" height="100%" ') : null);
  const quote = state.kind === "ok" ? !state.cart.checkoutEnabled : true;

  return (
    <div className={styles.cartPage}>
      <div className={styles.pageInner}>
        <h1 className={styles.title}>{quote ? "Tu cotización" : "Tu carrito"}</h1>
        <p className={styles.subtitle}>{quote ? "Revisa tus productos y envíanos la cotización por WhatsApp." : notice}</p>
        {!items.length ? (
          <div className={styles.empty}>
            <p className={styles.name}>Tu carrito está vacío.</p>
            <p className={styles.muted}>Agrega tarjetas SmartNFC o chapitas para tu mascota.</p>
            <div className={styles.links}><Link href="/personas#precio">Tarjetas NFC</Link><Link href="/mascotas#catalogo">Chapitas para mascotas</Link></div>
          </div>
        ) : (
          <div className={styles.layout}>
            <section aria-label="Productos">
              {state.kind === "error" && <p className={styles.error} role="alert">{state.message}</p>}
              {storageFailed && <p className={styles.error} role="alert">{STORAGE_ERROR}</p>}
              {lineError && <p className={styles.error} role="alert">{lineError}</p>}
              <ul className={styles.lines}>
                {(state.kind === "ok" ? state.cart.lines : []).map(l => {
                  const spec = PERSONALIZATION[l.id];
                  const it = item(l.key), front = cardFront(it), art = localArt(it);
                  const open = editing === l.key;
                  const chosen = l.personalization?.labels ?? [];
                  const missing = l.personalization?.missing ?? [];
                  return (
                    <li key={l.key} className={styles.card}>
                      {art ? <span className={styles.thumbArt} inert dangerouslySetInnerHTML={{ __html: art }} /> : front ? <span className={styles.thumbArt} inert><CardArt side={front} qrValue="https://www.smartnfc.cl" /></span> : <>
                      {/* eslint-disable-next-line @next/next/no-img-element -- miniatura decorativa de un recurso local existente */}
                      <img src={THUMBS[l.id]} alt="" width={112} height={84} className={styles.thumbLg} loading="lazy" /></>}
                      <div className={styles.cardBody}>
                        <div className={styles.cardTop}>
                          <div>
                            <p className={styles.cardName}>{l.name}</p>
                            <p className={styles.cardUnit}>{l.unitText} c/u · {l.line === "mascotas" ? "Mascotas" : l.line === "locales" ? "Locales" : "Personas"}</p>
                          </div>
                          <p className={styles.cardSubtotal}>{l.subtotalText}</p>
                        </div>
                        {(l.tier || l.discountText) && (
                          <p className={styles.chips}>
                            {l.tier && <span className={styles.chipOk}>Precio por volumen</span>}
                            {l.pack && <span className={styles.chipOk}>{l.pack}</span>}
                            {l.discountText && <span className={styles.chipOk}>Ahorras {l.discountText}</span>}
                            {l.tier?.next && <span className={styles.chipInfo}>Desde {l.tier.next.min} u.: {l.tier.next.unitText} c/u</span>}
                          </p>
                        )}
                        {l.eligibility && <p className={styles.cardNote}>{firstSentence(l.eligibility)}</p>}
                        {spec && (
                          <div className={styles.design}>
                            <p className={styles.designLine}>
                              {spec.fields.length > 0 && <span>{chosen.length ? chosen.join(" · ") : "Diseño por elegir"}</span>}
                              {missing.length > 0 && <span className={styles.chipWarn}>Elige {missing.join(" y ").toLowerCase()}</span>}
                              {spec.fields.length > 0 && !it?.design && !it?.options?.plantilla && (
                                <button type="button" className={styles.editBtn} aria-expanded={open} onClick={() => setEditing(open ? null : l.key)}>
                                  <PencilLine size={15} aria-hidden="true" />Editar diseño
                                </button>
                              )}
                            </p>
                            {open && (
                              <div className={styles.fields} role="group" aria-label={`Diseño de ${l.name}`}>
                                {spec.fields.filter(f => f.key !== "plantilla").map(f => (
                                  <label key={f.key} className={styles.field}>{f.label}
                                    <select value={it?.options?.[f.key] ?? ""} onChange={e => setCartOption(l.key, f.key, e.target.value)}>
                                      <option value="" disabled>Elegir</option>
                                      {f.options.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                    </select>
                                  </label>))}
                              </div>
                            )}
                            {isStudioProduct(l.id) && (() => { const d = it?.design; const texts = d ? STUDIO_TEXT_FIELDS.map(f => d[f.key]).filter(Boolean).join(" · ") : ""; const look = studioStyleSummary(d); const pics = studioImagesSummary(d, choiceFromOptions(it?.options).plantilla); return (
                              <p className={styles.designLine}>{texts && <span>Textos: {texts}</span>}{look && <span className={styles.cardNote}>{look}</span>}{pics && <span className={styles.cardNote}>Imágenes: {pics} (guardadas en este navegador)</span>}
                                <Link href={`/studio/tarjeta?linea=${encodeURIComponent(l.key)}`} className={styles.editBtn}>{d ? "Editar en Studio" : "Diseñar en Studio"}</Link>
                                {(d || it?.options?.plantilla) && <button type="button" className={styles.editBtn} onClick={() => duplicate(l.key)} aria-label={`Duplicar ${l.name}${d?.name ? ` de ${d.name}` : ""}`}><CopyPlus size={15} aria-hidden="true" />Duplicar</button>}</p>); })()}
                            {isLocalProduct(l.id) && (() => { const d = it?.local; const t = localTemplateOf(it?.options?.plantilla ?? ""); const texts = d ? [d.business, d.title].filter(Boolean).join(" · ") : ""; const pics = d ? localImageIds(d).length : 0; return (
                              <p className={styles.designLine}><span>{LOCAL_FORMATS[l.id].sizeLabel} · {it?.options?.orientacion === "horizontal" ? "horizontal" : "vertical"}{texts ? ` · ${texts}` : ""}</span>{pics > 0 && <span className={styles.cardNote}>Imágenes: {pics} (guardadas en este navegador)</span>}{!d && <span className={styles.chipWarn}>Diseño por completar · {t.name}</span>}
                                <Link href={`/studio/local?linea=${encodeURIComponent(l.key)}`} className={styles.editBtn}>{d ? "Editar en Studio Local" : "Diseñar en Studio Local"}</Link>
                                {d && <button type="button" className={styles.editBtn} onClick={() => duplicate(l.key)} aria-label={`Duplicar ${l.name}${d.business ? ` de ${d.business}` : ""}`}><CopyPlus size={15} aria-hidden="true" />Duplicar</button>}</p>); })()}
                            {l.notice && <p className={styles.cardNote}>{l.notice}</p>}
                            {COORDINATED[l.id] && <p className={styles.cardNote}>{COORDINATED[l.id]}</p>}
                          </div>
                        )}
                        <div className={styles.cardControls}>
                          <span className={styles.stepper}>
                            <button type="button" aria-label={`Quitar una unidad de ${l.name}`} disabled={qty(l.key) <= 1} onClick={() => set(l.key, qty(l.key) - 1)}>−</button>
                            <input type="number" inputMode="numeric" min={1} max={maxFor(l.key)} aria-label={`Cantidad de ${l.name}`} value={qty(l.key)} onChange={e => set(l.key, Number.parseInt(e.target.value, 10) || 1)} />
                            <button type="button" aria-label={`Agregar una unidad de ${l.name}`} disabled={qty(l.key) >= maxFor(l.key)} onClick={() => set(l.key, qty(l.key) + 1)}>+</button>
                          </span>
                          <button type="button" className={styles.trash} aria-label={`Eliminar ${l.name} del carrito`} onClick={() => remove(l.key)}><Trash2 size={19} aria-hidden="true" /></button>
                        </div>
                        {qty(l.key) >= maxFor(l.key) && <p className={styles.cardNote}>{quoteText}</p>}
                      </div>
                    </li>
                  );
                })}
              </ul>
              {hasCards && <Link href="/studio/tarjeta?nueva=1" className={styles.addLine}><Plus size={17} aria-hidden="true" />Agregar otra tarjeta con un diseño distinto</Link>}
              {hasLocal && <Link href="/studio/local?nueva=1" className={styles.addLine}><Plus size={17} aria-hidden="true" />Agregar otro soporte con un diseño distinto</Link>}
              {state.kind === "loading" && <p className={styles.muted} role="status">Calculando…</p>}
            </section>

            {state.kind === "ok" ? (quote ? <QuoteSummary cart={state.cart} designs={Object.fromEntries(items.filter(i => i.design).map(i => [i.key, i.design!]))} /> : (
              <OrderSummary cart={state.cart} deliveryHint="Se elige en el paso siguiente">
                <Link href="/carrito/compra" className={styles.next}>Continuar con los datos de compra</Link>
                <button type="button" className={styles.remove} onClick={clearCart}>Vaciar carrito</button>
              </OrderSummary>
            )) : <aside className={styles.quoteSummary} aria-label="Resumen de tu cotización"><p>Calculando…</p></aside>}
          </div>
        )}
        <ul className={styles.trust} aria-label="Por qué cotizar con SmartNFC">
          <li><Headset size={22} aria-hidden="true" />Compra asesorada</li>
          <li><Truck size={22} aria-hidden="true" />Despacho a Chile, sujeto a confirmación</li>
          <li><ShieldCheck size={22} aria-hidden="true" />Soporte directo</li>
        </ul>
      </div>
    </div>
  );
}

/** Resumen de cotización: panel azul marino con lo esencial; neto e IVA en «Ver detalle de precios». */
function QuoteSummary({ cart, designs }: { cart: PricedCart; designs: CartDesigns }) {
  const grossClp = cart.productsSubtotalClp + cart.discountClp;
  const fmt = (n: number) => "$" + n.toLocaleString("es-CL");
  return (
    <aside className={styles.quoteSummary} aria-label="Resumen de tu cotización">
      <h2>Resumen de tu cotización</h2>
      <div className={styles.qRow}><span>Productos ({cart.itemCount})</span><span>{fmt(grossClp)}</span></div>
      {cart.discountText && <div className={`${styles.qRow} ${styles.qDiscount}`}><span>{cart.lines.some(l => l.pack) ? "Descuentos (volumen y packs Mini)" : "Descuentos por volumen"}</span><span>−{cart.discountText}</span></div>}
      <div className={styles.qRow}><span>Despacho</span><span>Por confirmar</span></div>
      <div className={styles.qTotal}><span>Subtotal</span><b>{cart.productsSubtotalText}</b></div>
      <p className={styles.qTax}>{cart.tax.note.replace(/^./, c => c.toUpperCase())}</p>
      <details className={styles.qDetails}>
        <summary>Ver detalle de precios</summary>
        <div className={styles.qRow}><span>Neto</span><span>{cart.tax.netText}</span></div>
        <div className={styles.qRow}><span>IVA</span><span>{cart.tax.ivaText}</span></div>
        {cart.lines.map(l => <div key={l.key} className={styles.qRow}><span>{l.quantity} × {l.name}</span><span>{l.subtotalText}</span></div>)}
      </details>
      <a href={cartQuoteUrl(cart, designs)} target="_blank" rel="noopener noreferrer" className={styles.qCta}><WhatsAppIcon width={22} height={22} aria-hidden="true" />Cotizar por WhatsApp</a>
      <p className={styles.qNoCommit}>Sin compromiso de compra</p>
      <p className={styles.qFine}>El despacho y las condiciones finales se confirman al cotizar.</p>
      <details className={styles.qExplore}>
        <summary>Seguir explorando productos</summary>
        <Link href="/personas#precio">Tarjetas NFC · Personas</Link>
        <Link href="/mascotas#catalogo">Chapitas · Mascotas</Link>
      </details>
      <button type="button" className={styles.qClear} onClick={clearCart}>Vaciar carrito</button>
    </aside>
  );
}
