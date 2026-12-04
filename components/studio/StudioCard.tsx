// C2a · Editor público de SmartNFC Studio. Reutiliza CardPreview, las plantillas y la validación de impresión del
// editor privado mediante lib/physical-card/public-design (sin sesión, empresa ni server actions).
// El borrador se conserva en este navegador; «Agregar al carrito» guarda plantilla, color y textos en el producto CARD.
"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Check, ShoppingCart } from "lucide-react";
import CardPreview from "../physical-card/CardPreview";
import { saveStudioDesign, useCartItems } from "../cart/cart-store";
import { COLOR_HEX } from "../../lib/personas/answers";
import { PERSONAS_LABELS } from "../../content/flows/personas";
import {
  STUDIO_COLORS, STUDIO_DEFAULT_CHOICE, STUDIO_EMPTY_DESIGN, STUDIO_ESTILOS, STUDIO_TEXT_FIELDS, cleanStudioText, isColor, isEstilo,
  sanitizeStudioDesign, studioFindings, studioSides, templateFor, type StudioChoice, type StudioDesign, type StudioProductId,
} from "../../lib/physical-card/public-design";
import styles from "./studio.module.css";

const PRODUCT: StudioProductId = "CARD";
const DRAFT_KEY = "smartnfc:studio:draft:v1";
type Draft = { choice: StudioChoice; design: StudioDesign };

function readDraft(): Draft | null {
  try {
    const r = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null") as { choice?: { estilo?: unknown; color?: unknown }; design?: unknown } | null;
    if (!r) return null;
    return { choice: { estilo: isEstilo(r.choice?.estilo) ? r.choice.estilo : STUDIO_DEFAULT_CHOICE.estilo, color: isColor(r.choice?.color) ? r.choice.color : STUDIO_DEFAULT_CHOICE.color },
      design: sanitizeStudioDesign(r.design) ?? STUDIO_EMPTY_DESIGN };
  } catch { return null; }
}

export default function StudioCard({ demoUrl, tiers }: { demoUrl: string; tiers: { label: string; price: string }[] }) {
  const items = useCartItems();
  const inCart = items.find(i => i.id === PRODUCT);
  const [draft, setDraft] = useState<Draft>({ choice: STUDIO_DEFAULT_CHOICE, design: STUDIO_EMPTY_DESIGN });
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);

  // Al abrir: el diseño guardado en el carrito manda; si no hay, el borrador de este navegador.
  useEffect(() => {
    const stored = inCart && (inCart.design || inCart.options) ? {
      choice: { estilo: isEstilo(inCart.options?.estilo) ? inCart.options.estilo : STUDIO_DEFAULT_CHOICE.estilo, color: isColor(inCart.options?.color) ? inCart.options.color : STUDIO_DEFAULT_CHOICE.color },
      design: inCart.design ?? STUDIO_EMPTY_DESIGN } : readDraft();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga única desde el almacenamiento del navegador
    if (stored) setDraft(stored);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (ready) try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* sin almacenamiento */ } }, [draft, ready]);

  const sides = useMemo(() => studioSides(draft.choice, draft.design), [draft]);
  const findings = useMemo(() => studioFindings(draft.choice, draft.design), [draft]);
  const synced = !!inCart && inCart.options?.estilo === draft.choice.estilo && inCart.options?.color === draft.choice.color
    && JSON.stringify(inCart.design ?? null) === JSON.stringify(sanitizeStudioDesign(draft.design));
  const setChoice = (c: Partial<StudioChoice>) => { setSaved(false); setDraft(d => ({ ...d, choice: { ...d.choice, ...c } })); };
  const setText = (k: keyof StudioDesign, v: string, max: number) => { setSaved(false); setDraft(d => ({ ...d, design: { ...d.design, [k]: cleanStudioText(v, max) } })); };
  const save = () => { saveStudioDesign(PRODUCT, { ...draft.choice }, draft.design); setSaved(true); };

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>SmartNFC Studio</p>
          <h1 className={styles.title}>Diseña tu tarjeta NFC</h1>
          <p className={styles.lead}>Elige la plantilla, el color y los textos. Guardamos tu diseño en el carrito y lo confirmamos contigo antes de producir.</p>
        </header>

        <div className={styles.layout}>
          <section className={styles.panel} aria-label="Opciones de diseño">
            <fieldset className={styles.group}>
              <legend>Plantilla</legend>
              <div className={styles.templates}>
                {STUDIO_ESTILOS.map(e => {
                  const t = templateFor(e);
                  return (
                    <button key={e} type="button" aria-pressed={draft.choice.estilo === e} className={styles.template} onClick={() => setChoice({ estilo: e })}>
                      <span className={styles.swatch} style={{ background: t.colors[0], borderColor: t.colors[0] === "#FFFFFF" ? "#d5dfec" : t.colors[0] }}>
                        <span style={{ background: COLOR_HEX[draft.choice.color] }} data-layout={t.layout} />
                      </span>
                      <span>{PERSONAS_LABELS.estilo[e]}<small>{t.name}</small></span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Color</legend>
              <div className={styles.colors}>
                {STUDIO_COLORS.map(c => (
                  <button key={c} type="button" aria-pressed={draft.choice.color === c} aria-label={PERSONAS_LABELS.color[c]} title={PERSONAS_LABELS.color[c]}
                    className={styles.color} style={{ background: COLOR_HEX[c] }} onClick={() => setChoice({ color: c })}>
                    {draft.choice.color === c && <Check size={16} aria-hidden="true" />}
                  </button>
                ))}
              </div>
              <p className={styles.hint}>Color: <b>{PERSONAS_LABELS.color[draft.choice.color]}</b></p>
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Textos de la tarjeta</legend>
              {STUDIO_TEXT_FIELDS.map(f => (
                <label key={f.key} className={styles.field}>
                  <span>{f.label}</span>
                  <input value={draft.design[f.key]} maxLength={f.max} placeholder={f.placeholder} autoComplete="off" onChange={e => setText(f.key, e.target.value, f.max)} />
                </label>
              ))}
              <p className={styles.hint}>Solo lo que irá impreso. Teléfono, correo y redes van en tu perfil digital, que se actualiza sin reimprimir.</p>
            </fieldset>
          </section>

          <section className={styles.preview} aria-label="Vista previa">
            <div className={styles.cards} inert>
              <CardPreview side={sides.front} publicUrl={demoUrl} label="Frente" textSize="card" />
              <CardPreview side={sides.back} publicUrl={demoUrl} label="Reverso · QR de muestra" textSize="card" />
            </div>
            <p className={styles.qrNote}>El QR de esta vista es solo una muestra. SmartNFC vincula el chip NFC y el QR definitivos a tu perfil al producir la tarjeta.</p>

            {findings.length > 0 && (
              <ul className={styles.findings} aria-label="Revisión del diseño">
                {findings.map(f => <li key={f.message}><AlertTriangle size={16} aria-hidden="true" />{f.message}</li>)}
              </ul>
            )}

            <div className={styles.buy}>
              <div>
                <p className={styles.priceLabel}>Tarjeta NFC personalizada · IVA incluido</p>
                <ul className={styles.tiers}>{tiers.map(t => <li key={t.label}><span>{t.label}</span><b>{t.price}</b> c/u</li>)}</ul>
              </div>
              <button type="button" className={styles.cta} onClick={save} disabled={!ready || synced}>
                <ShoppingCart size={19} aria-hidden="true" />
                {synced ? "Diseño guardado en el carrito" : inCart ? "Guardar cambios en el carrito" : "Agregar al carrito"}
              </button>
              <p className={styles.status} role="status">
                {saved && synced ? <>Listo. <Link href="/carrito">Ver carrito</Link></> : inCart ? <><Link href="/carrito">Ver carrito</Link> · {inCart.quantity} {inCart.quantity === 1 ? "tarjeta" : "tarjetas"}</> : "El precio final lo calcula el carrito según la cantidad."}
              </p>
            </div>
            <p className={styles.fine}>Vista previa referencial: no es el arte final. Colores y proporciones pueden variar levemente en la impresión.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
