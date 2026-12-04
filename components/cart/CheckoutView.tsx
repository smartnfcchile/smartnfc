// B3.2 · Datos de compra como invitado (DEMOSTRACIÓN). Una sola página: contacto, entrega, facturación y resumen.
// Los datos del comprador solo viven en el estado de esta página: no se guardan (ni localStorage ni sessionStorage)
// y NO se envían al servidor. Solo se aceptan datos ficticios. El botón de pago está deshabilitado.
"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useCartItems } from "./cart-store";
import { usePricedCart } from "./usePricedCart";
import OrderSummary from "./OrderSummary";
import { EMPTY_BUYER, FICTITIOUS_BUYER, validateBuyer, type BuyerDraft, type BuyerErrors } from "../../lib/checkout/buyer";
import { REPLACEMENT_KIND } from "../../lib/cart/products";
import styles from "./cart.module.css";

type Units = { card: { id: string; label: string }[]; pet: { id: string; label: string }[] };
type UnitsState = { kind: "idle" } | { kind: "loading" } | { kind: "login" } | { kind: "ok"; units: Units } | { kind: "error" };

export default function CheckoutView({ notice }: { notice: string }) {
  const items = useCartItems();
  const [buyer, setBuyer] = useState<BuyerDraft>(EMPTY_BUYER);
  const [errors, setErrors] = useState<BuyerErrors>({});
  const [checked, setChecked] = useState(false);
  const [selected, setSelected] = useState<{ card?: string; pet?: string }>({});
  const kinds = [...new Set(items.flatMap(i => (REPLACEMENT_KIND[i.id] ? [REPLACEMENT_KIND[i.id]!] : [])))];
  const [units, setUnits] = useState<UnitsState>({ kind: "idle" });
  const state = usePricedCart(items, { delivery: buyer.delivery, replacementUnits: selected });

  useEffect(() => {
    if (!kinds.length || units.kind !== "idle") return;
    setUnits({ kind: "loading" });
    fetch("/api/cart/replacement-units", { cache: "no-store" })
      .then(async r => setUnits(r.status === 401 ? { kind: "login" } : r.ok ? { kind: "ok", units: (await r.json()).units } : { kind: "error" }))
      .catch(() => setUnits({ kind: "error" }));
  }, [kinds.length, units.kind]);

  const upd = (patch: Partial<BuyerDraft>) => { setBuyer(b => ({ ...b, ...patch })); setChecked(false); };
  const err = (k: string) => (errors[k] ? <span className={styles.fieldError}>{errors[k]}</span> : null);
  const input = (label: string, k: string, value: string, onChange: (v: string) => void, type = "text", auto = "off") => (
    <label className={styles.field}>{label}<input type={type} autoComplete={auto} value={value} onChange={e => onChange(e.target.value)} aria-invalid={!!errors[k]} />{err(k)}</label>
  );
  const review = () => { const e = validateBuyer(buyer, { demo: true }); setErrors(e); setChecked(Object.keys(e).length === 0); };

  if (!items.length) return (
    <div className={styles.page}><h1 className={styles.title}>Datos de compra</h1>
      <div className={styles.empty}><p className={styles.name}>Tu carrito está vacío.</p><div className={styles.links}><Link href="/personas#precio">Ver Personas</Link><Link href="/mascotas#catalogo">Ver Mascotas</Link></div></div>
    </div>);

  return (
    <div className={styles.page}>
      <Link href="/carrito" className={styles.muted}>← Volver al carrito</Link>
      <h1 className={styles.title}>Datos de compra</h1>
      <p className={styles.demo} role="note">{notice} Usa solo datos ficticios: no se guardan ni se envían.</p>
      <div className={styles.layout}>
        <form className={styles.form} onSubmit={e => { e.preventDefault(); review(); }} noValidate>
          <button type="button" className={styles.ghost} onClick={() => { setBuyer(FICTITIOUS_BUYER); setErrors({}); setChecked(false); }}>Completar con datos ficticios</button>
          <fieldset className={styles.fieldset}><legend>Contacto</legend>
            {input("Nombre", "name", buyer.name, v => upd({ name: v }))}
            <div className={styles.grid2}>
              {input("Correo electrónico", "email", buyer.email, v => upd({ email: v }), "email")}
              {input("Teléfono", "phone", buyer.phone, v => upd({ phone: v }), "tel")}
            </div>
          </fieldset>
          <fieldset className={styles.fieldset}><legend>Entrega</legend>
            <div className={styles.choices} role="radiogroup" aria-label="Modalidad de entrega">
              {(["shipping", "pickup"] as const).map(m => (
                <label key={m} className={styles.choice}><input type="radio" name="delivery" checked={buyer.delivery === m} onChange={() => upd({ delivery: m })} />{m === "shipping" ? "Despacho a domicilio" : "Retiro presencial"}</label>))}
            </div>
            {buyer.delivery === "shipping" ? <>
              <div className={styles.grid2}>
                {input("Calle", "address.street", buyer.address.street, v => upd({ address: { ...buyer.address, street: v } }))}
                {input("Número", "address.number", buyer.address.number, v => upd({ address: { ...buyer.address, number: v } }))}
                {input("Depto. u oficina (opcional)", "address.unit", buyer.address.unit, v => upd({ address: { ...buyer.address, unit: v } }))}
                {input("Comuna", "address.commune", buyer.address.commune, v => upd({ address: { ...buyer.address, commune: v } }))}
                {input("Región", "address.region", buyer.address.region, v => upd({ address: { ...buyer.address, region: v } }))}
              </div>
              <p className={styles.pending}>Costo, cobertura, transportista y plazo de despacho: por definir. Se informarán antes de confirmar cualquier compra.</p>
            </> : <p className={styles.pending}>Lugar, horario y condiciones de retiro: por definir.</p>}
          </fieldset>
          <fieldset className={styles.fieldset}><legend>Documento tributario</legend>
            <div className={styles.choices} role="radiogroup" aria-label="Documento">
              {(["boleta", "factura"] as const).map(d => (
                <label key={d} className={styles.choice}><input type="radio" name="document" checked={buyer.document === d} onChange={() => upd({ document: d })} />{d === "boleta" ? "Boleta" : "Factura"}</label>))}
            </div>
            {buyer.document === "factura" && <div className={styles.grid2}>
              {input("RUT", "invoice.rut", buyer.invoice.rut, v => upd({ invoice: { ...buyer.invoice, rut: v } }))}
              {input("Razón social", "invoice.businessName", buyer.invoice.businessName, v => upd({ invoice: { ...buyer.invoice, businessName: v } }))}
              {input("Giro", "invoice.activity", buyer.invoice.activity, v => upd({ invoice: { ...buyer.invoice, activity: v } }))}
              {input("Dirección de facturación", "invoice.address", buyer.invoice.address, v => upd({ invoice: { ...buyer.invoice, address: v } }))}
            </div>}
          </fieldset>
          {kinds.length > 0 && <fieldset className={styles.fieldset}><legend>Verificación de titularidad (reposiciones)</legend>
            {units.kind === "loading" && <p className={styles.muted}>Verificando sesión…</p>}
            {units.kind === "login" && <p className={styles.note}>Para reponer necesitas iniciar sesión con la cuenta titular. <Link href="/login">Iniciar sesión</Link></p>}
            {units.kind === "error" && <p className={styles.error}>No pudimos verificar la titularidad.</p>}
            {units.kind === "ok" && kinds.map(k => (
              <label key={k} className={styles.field}>{k === "card" ? "Tarjeta a reponer" : "Mascota cuya chapita se repone"}
                <select value={selected[k] ?? ""} onChange={e => setSelected(s => ({ ...s, [k]: e.target.value }))}>
                  <option value="">{units.units[k].length ? "Elegir" : "No tienes unidades que reponer"}</option>
                  {units.units[k].map(u => <option key={u.id} value={u.id}>{u.label}</option>)}
                </select>
              </label>))}
          </fieldset>}
          <button type="submit" className={styles.next}>Revisar datos</button>
          {checked && <p className={styles.note} role="status">Datos completos (demostración). No se enviaron ni se guardaron.</p>}
        </form>
        {state.kind === "ok" ? <OrderSummary cart={state.cart} /> : <aside className={styles.summary}><p className={state.kind === "error" ? styles.error : styles.muted}>{state.kind === "error" ? state.message : "Calculando…"}</p></aside>}
      </div>
    </div>
  );
}
