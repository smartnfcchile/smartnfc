// B3.2 · Datos de compra como invitado (DEMOSTRACIÓN). Una sola página: contacto, entrega, facturación y resumen.
// Los datos del comprador solo viven en el estado de esta página: no se guardan (ni localStorage ni sessionStorage)
// y NO se envían al servidor. Solo se aceptan datos ficticios. El botón de pago está deshabilitado.
// C3a · Con ORDERS_ENABLED (servidor) se puede ENVIAR un pedido sin pago para confirmación manual: el servidor recalcula
// todo, guarda el pedido y luego recibe los originales de las imágenes desde este navegador. Sigue sin cobro.
"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { clearCart, readCartItems, useCartItems } from "./cart-store";
import { keepImagesForOrder, productionVariant, type ProductionFile } from "../studio/image-store";
import { planImages } from "../../lib/orders/image-plan";
import { ORDER_CONSENT_LABEL, ORDER_CONSENT_VERSION } from "../../lib/orders/public";
import { usePricedCart } from "./usePricedCart";
import OrderSummary from "./OrderSummary";
import { EMPTY_BUYER, FICTITIOUS_BUYER, validateBuyer, type BuyerDraft, type BuyerErrors } from "../../lib/checkout/buyer";
import { REPLACEMENT_KIND } from "../../lib/cart/products";
import styles from "./cart.module.css";

type Units = { card: { id: string; label: string }[]; pet: { id: string; label: string }[] };
type UnitsState = { kind: "idle" } | { kind: "loading" } | { kind: "login" } | { kind: "ok"; units: Units } | { kind: "error" };
type Sent = { kind: "idle" } | { kind: "sending"; step: string } | { kind: "error"; message: string } | { kind: "done"; number: string; missing: number; original: number; stored: number; reviewPath: string | null };
type Upload = { sha256: string; grant: { mode: "server"; url: string } | { mode: "direct"; pathname: string; handleUploadUrl: string } };

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), b => (b % 36).toString(36)).join("");
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`);
/** C3b.1 · Versiones de producción (una por imagen, con la mayor exigencia entre líneas). Las que fallan quedan pendientes. */
async function prepareImages(onStep: (s: string) => void): Promise<ProductionFile[]> {
  const plans = [...planImages(readCartItems().map(i => ({ productId: i.id, options: i.options, design: i.design ?? i.local ?? null }))).values()];
  const out: ProductionFile[] = [];
  for (const [i, plan] of plans.entries()) {
    onStep(`Optimizando imagen ${i + 1} de ${plans.length}…`);
    try { out.push(await productionVariant(plan.ref, plan)); } catch { /* sin archivo local: queda pendiente y SmartNFC lo pedirá */ }
  }
  return out;
}
/** Sube cada archivo distinto una sola vez (SHA-256). Devuelve cuántos no se pudieron enviar. */
async function uploadFiles(number: string, token: string, uploads: Upload[], files: ProductionFile[], onStep: (s: string) => void): Promise<number> {
  let missing = 0;
  for (const [i, u] of uploads.entries()) {
    onStep(`Enviando imagen ${i + 1} de ${uploads.length}…`);
    const f = files.find(x => x.sha256 === u.sha256);
    if (!f) { missing++; continue; }
    try {
      let ok: boolean;
      if (u.grant.mode === "server") {
        const r = await fetch(u.grant.url, { method: "POST", headers: { "Content-Type": f.type, "X-Order-Number": number, "X-Asset-Sha256": f.sha256, Authorization: `Bearer ${token}` }, body: f.blob });
        ok = r.ok;
      } else {
        const { upload } = await import("@vercel/blob/client");
        await upload(u.grant.pathname, f.blob, { access: "private", handleUploadUrl: u.grant.handleUploadUrl, contentType: f.type, clientPayload: JSON.stringify({ number, token }) });
        ok = (await fetch("/api/public/orders/assets/complete", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ number, sha256: f.sha256 }) })).ok;
      }
      if (!ok) missing++;
    } catch { missing++; }
  }
  return missing;
}

export default function CheckoutView({ notice, orders = false }: { notice: string; orders?: boolean }) {
  const items = useCartItems();
  const [buyer, setBuyer] = useState<BuyerDraft>(EMPTY_BUYER);
  const [errors, setErrors] = useState<BuyerErrors>({});
  const [checked, setChecked] = useState(false);
  const [selected, setSelected] = useState<{ card?: string; pet?: string }>({});
  const kinds = [...new Set(items.flatMap(i => (REPLACEMENT_KIND[i.id] ? [REPLACEMENT_KIND[i.id]!] : [])))];
  const [units, setUnits] = useState<UnitsState>({ kind: "idle" });
  const state = usePricedCart(items, { delivery: buyer.delivery, ...(buyer.delivery === "local" ? { commune: buyer.address.commune } : {}), replacementUnits: selected });
  const choices = state.kind === "ok" ? state.cart.deliveryChoices : [];
  const choice = choices.find(c => c.mode === buyer.delivery);
  // D1 · Si la modalidad elegida no está habilitada, se propone la primera disponible.
  const firstChoice = choices[0]?.mode;
  useEffect(() => { if (firstChoice && !choice) setBuyer(b => ({ ...b, delivery: firstChoice })); }, [firstChoice, choice]);
  const [consent, setConsent] = useState(false);
  const [sent, setSent] = useState<Sent>({ kind: "idle" });
  const idem = useRef<string | null>(null); // misma clave en los reintentos del mismo pedido (sin duplicados)
  const prepared = useRef<ProductionFile[] | null>(null); // versiones de producción ya calculadas (reintentos)

  async function sendOrder() {
    idem.current ??= newKey();
    const step = (s: string) => setSent({ kind: "sending", step: s });
    step("Preparando imágenes…");
    const files = (prepared.current ??= await prepareImages(step));
    step("Enviando pedido…");
    const images = files.map(f => ({ ref: f.ref, sha256: f.sha256, type: f.type, bytes: f.blob.size, width: f.width, height: f.height, variant: f.variant, originalBytes: f.originalBytes }));
    const body = { idempotencyKey: idem.current, consent, consentVersion: ORDER_CONSENT_VERSION, buyer, images, items: readCartItems().map(i => ({ key: i.key, id: i.id, quantity: i.quantity, options: i.options, design: i.design ?? i.local })) };
    try {
      const r = await fetch("/api/public/orders", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { if (j.fields) setErrors(j.fields); setSent({ kind: "error", message: (j.errors ?? [j.error ?? "No pudimos enviar tu pedido."]).join(" ") }); return; }
      const missing = j.uploadToken && j.uploads?.length ? await uploadFiles(j.number, j.uploadToken, j.uploads, files, step) : 0;
      // Los originales siguen en este navegador mientras el pedido sea editable (no se borran al vaciar el carrito).
      keepImagesForOrder(j.number, files.map(f => f.ref));
      const unique = [...new Map(files.map(f => [f.sha256, f])).values()];
      setSent({ kind: "done", number: j.number, missing, original: unique.reduce((a, f) => a + f.originalBytes, 0), stored: unique.reduce((a, f) => a + f.blob.size, 0), reviewPath: typeof j.reviewPath === "string" ? j.reviewPath : null });
      if (!missing) { clearCart(); idem.current = null; prepared.current = null; }
    } catch { setSent({ kind: "error", message: "No pudimos conectar. Tu pedido no se envió; intenta nuevamente." }); }
  }

  useEffect(() => {
    if (!kinds.length || units.kind !== "idle") return;
    setUnits({ kind: "loading" });
    fetch("/api/cart/replacement-units", { cache: "no-store" })
      .then(async r => setUnits(r.status === 401 ? { kind: "login" } : r.ok ? { kind: "ok", units: (await r.json()).units } : { kind: "error" }))
      .catch(() => setUnits({ kind: "error" }));
  }, [kinds.length, units.kind]);

  const upd = (patch: Partial<BuyerDraft>) => { setBuyer(b => ({ ...b, ...patch })); setChecked(false); if (sent.kind === "error") setSent({ kind: "idle" }); };
  const err = (k: string) => (errors[k] ? <span className={styles.fieldError}>{errors[k]}</span> : null);
  const input = (label: string, k: string, value: string, onChange: (v: string) => void, type = "text", auto = "off") => (
    <label className={styles.field}>{label}<input type={type} autoComplete={auto} value={value} onChange={e => onChange(e.target.value)} aria-invalid={!!errors[k]} />{err(k)}</label>
  );
  const review = () => { const e = validateBuyer(buyer, { demo: true }); setErrors(e); setChecked(Object.keys(e).length === 0); };

  if (sent.kind === "done") return (
    <div className={styles.page}><h1 className={styles.title}>Pedido recibido</h1>
      <div className={styles.empty} role="status">
        <p className={styles.name}>Número de pedido: <strong>{sent.number}</strong></p>
        <p>Estado: <strong>por confirmar</strong>. Pago: <strong>pendiente</strong>: no se ha cobrado nada.</p>
        <p className={styles.muted}>SmartNFC revisará tu diseño y te contactará para confirmar despacho, plazos y pago antes de fabricar.</p>
        {sent.reviewPath && <div className={styles.pending}>
          <p><b>Tu enlace privado del pedido:</b> úsalo para revisar y aceptar el total definitivo{buyer.delivery === "shipping" ? " cuando SmartNFC cotice el despacho" : ""}. Guárdalo: no lo compartas.</p>
          <p><a href={sent.reviewPath} className={styles.reviewLink}>{typeof window === "undefined" ? sent.reviewPath : `${window.location.origin}${sent.reviewPath}`}</a></p>
        </div>}
        {sent.original > 0 && <p className={styles.muted}>Imágenes preparadas para impresión: {kb(sent.original)} → {kb(sent.stored)} enviados. Tus archivos originales siguen guardados en este navegador.</p>}
        {sent.missing > 0 && <>
          <p className={styles.error}>No pudimos enviar {sent.missing} imagen{sent.missing === 1 ? "" : "es"}. Tu pedido quedó registrado; reintenta desde este navegador o te las pediremos.</p>
          <button type="button" className={styles.next} onClick={sendOrder}>Reintentar envío de imágenes</button>
        </>}
        <div className={styles.links}><Link href="/">Volver al inicio</Link></div>
      </div>
    </div>);

  if (!items.length) return (
    <div className={styles.page}><h1 className={styles.title}>Datos de compra</h1>
      <div className={styles.empty}><p className={styles.name}>Tu carrito está vacío.</p><div className={styles.links}><Link href="/personas#precio">Ver Personas</Link><Link href="/mascotas#catalogo">Ver Mascotas</Link></div></div>
    </div>);

  return (
    <div className={styles.page}>
      <Link href="/carrito" className={styles.muted}>← Volver al carrito</Link>
      <h1 className={styles.title}>Datos de compra</h1>
      <p className={styles.demo} role="note">{orders ? notice : <>{notice} Usa solo datos ficticios: no se guardan ni se envían.</>}</p>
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
            {/* D1 · Solo las modalidades habilitadas en Superadmin; lo no configurado no se ofrece. */}
            <div className={styles.choices} role="radiogroup" aria-label="Modalidad de entrega">
              {choices.map(c => (
                <label key={c.mode} className={styles.choice}><input type="radio" name="delivery" checked={buyer.delivery === c.mode} onChange={() => upd({ delivery: c.mode })} />{c.label} · {c.costText}</label>))}
            </div>
            {state.kind === "ok" && !choices.length && <p className={styles.error}>No hay modalidades de entrega disponibles por ahora. Escríbenos por WhatsApp.</p>}
            {buyer.delivery === "pickup" && choice && <p className={styles.pending}>Retiro gratis en {choice.location}. Horario: {choice.hours}.</p>}
            {(buyer.delivery === "shipping" || buyer.delivery === "local") && <>
              <div className={styles.grid2}>
                {input("Calle", "address.street", buyer.address.street, v => upd({ address: { ...buyer.address, street: v } }))}
                {input("Número", "address.number", buyer.address.number, v => upd({ address: { ...buyer.address, number: v } }))}
                {input("Depto. u oficina (opcional)", "address.unit", buyer.address.unit, v => upd({ address: { ...buyer.address, unit: v } }))}
                {buyer.delivery === "local" && choice ? <label className={styles.field}>Comuna<select value={choice.communes.some(c => c === buyer.address.commune) ? buyer.address.commune : ""} onChange={e => upd({ address: { ...buyer.address, commune: e.target.value } })} aria-invalid={!!errors["address.commune"]}>
                  <option value="">Elige tu comuna</option>{choice.communes.map(c => <option key={c} value={c}>{c}</option>)}</select>{err("address.commune")}</label>
                  : input("Comuna", "address.commune", buyer.address.commune, v => upd({ address: { ...buyer.address, commune: v } }))}
                {input("Región", "address.region", buyer.address.region, v => upd({ address: { ...buyer.address, region: v } }))}
              </div>
              {buyer.delivery === "local"
                ? <p className={styles.pending}>Despacho local: {choice?.costText}{choice?.leadTime ? ` · ${choice.leadTime}` : ""}. Solo para las comunas de la lista.</p>
                : <p className={styles.pending}>Despacho nacional: SmartNFC cotiza el costo y el transportista después de recibir tu pedido. Te compartiremos un enlace privado para revisar y aceptar el total antes de cualquier pago.</p>}
            </>}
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
          {checked && !orders && <p className={styles.note} role="status">Datos completos (demostración). No se enviaron ni se guardaron.</p>}
          {checked && orders && <div className={styles.fieldset}>
            <label className={styles.choice}><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> <span>{ORDER_CONSENT_LABEL} <Link href="/privacidad">Aviso de privacidad</Link>.</span></label>
            <button type="button" className={styles.next} disabled={!consent || sent.kind === "sending"} onClick={sendOrder}>{sent.kind === "sending" ? sent.step : "Enviar pedido para confirmación"}</button>
            <p className={styles.muted}>Sin pago: SmartNFC confirma el pedido manualmente. El despacho se informa antes de confirmar.</p>
            {sent.kind === "error" && <p className={styles.error} role="alert">{sent.message}</p>}
          </div>}
        </form>
        {state.kind === "ok" ? <OrderSummary cart={state.cart} /> : <aside className={styles.summary}><p className={state.kind === "error" ? styles.error : styles.muted}>{state.kind === "error" ? state.message : "Calculando…"}</p></aside>}
      </div>
    </div>
  );
}
