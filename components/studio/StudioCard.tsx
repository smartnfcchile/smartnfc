// C2a/C2b · Editor público de SmartNFC Studio. Plantillas, colores, tipografía y textos sobre el dibujador común
// (CardArt = el mismo SVG que se exporta). Sin sesión, empresa ni server actions; sin carga de imágenes.
// El borrador se conserva en este navegador; «Agregar al carrito» guarda plantilla (opción validada por el servidor) y
// diseño (textos y estilo) en el producto CARD. Carritos de C1/C2a (estilo + color) se abren como su plantilla equivalente.
"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, AlignCenter, AlignLeft, AlignRight, RotateCcw, ShoppingCart } from "lucide-react";
import CardArt from "../physical-card/CardArt";
import { readCartItems, saveStudioDesign, useCartItems } from "../cart/cart-store";
import { FONT_STACK, type FontFamily } from "../../lib/physical-card/render";
import { STUDIO_CATEGORIES, STUDIO_TEMPLATES, type StudioCategory, type StudioColorKey } from "../../lib/physical-card/studio-templates";
import {
  ALIGN_LABELS, FONT_LABELS, NAME_SCALE, PRESET_COLORS, STUDIO_DEFAULT_TEMPLATE, STUDIO_EMPTY_DESIGN, STUDIO_TEXT_FIELDS,
  canEdit, choiceFromOptions, cleanStudioText, effectiveColors, isStudioTemplateId, normalizeHex, sanitizeStudioDesign,
  studioFindings, studioSides, templateOf, type StudioAlign, type StudioDesign, type StudioProductId, type StudioStyle,
} from "../../lib/physical-card/public-design";
import styles from "./studio.module.css";

const PRODUCT: StudioProductId = "CARD";
const DRAFT_KEY = "smartnfc:studio:draft:v2";
type Draft = { plantilla: string; design: StudioDesign };
const COLOR_LABELS: Record<StudioColorKey, string> = { background: "Fondo", accent: "Acento", text: "Texto" };
const ALIGN_ICON = { left: AlignLeft, center: AlignCenter, right: AlignRight } as const;

function readDraft(): Draft | null {
  try {
    const r = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null") as { plantilla?: unknown; design?: unknown } | null;
    if (!r) return null;
    return { plantilla: isStudioTemplateId(r.plantilla) ? r.plantilla : STUDIO_DEFAULT_TEMPLATE, design: sanitizeStudioDesign(r.design) ?? STUDIO_EMPTY_DESIGN };
  } catch { return null; }
}

export default function StudioCard({ demoUrl, tiers }: { demoUrl: string; tiers: { label: string; price: string }[] }) {
  const items = useCartItems();
  const inCart = items.find(i => i.id === PRODUCT);
  const [draft, setDraft] = useState<Draft>({ plantilla: STUDIO_DEFAULT_TEMPLATE, design: STUDIO_EMPTY_DESIGN });
  const [category, setCategory] = useState<StudioCategory>("corporativa");
  const [face, setFace] = useState<"front" | "back">("front");
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);

  // Al abrir: el diseño guardado en el carrito manda; si no hay, el borrador de este navegador.
  // Se lee el almacén directamente: durante la hidratación `useCartItems` aún entrega el carrito vacío.
  useEffect(() => {
    let next = readDraft();
    const stored = readCartItems().find(i => i.id === PRODUCT);
    if (stored && (stored.design || stored.options)) {
      const inCart = stored;
      const { plantilla, legacyAccent } = choiceFromOptions(inCart.options);
      const design = inCart.design ?? STUDIO_EMPTY_DESIGN;
      next = { plantilla, design: legacyAccent && !design.style?.accent ? { ...design, style: { ...design.style, accent: legacyAccent } } : design };
    }
    /* eslint-disable react-hooks/set-state-in-effect -- carga única desde el almacenamiento del navegador */
    if (next) { setDraft(next); setCategory(templateOf(next.plantilla).category); }
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (ready) try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* sin almacenamiento */ } }, [draft, ready]);

  const tpl = templateOf(draft.plantilla);
  const style = draft.design.style ?? {};
  const colors = effectiveColors(tpl, style);
  const sides = useMemo(() => studioSides(draft.plantilla, draft.design), [draft]);
  const findings = useMemo(() => studioFindings(draft.plantilla, draft.design), [draft]);
  const textsOnly = useMemo(() => ({ ...draft.design, style: undefined }), [draft.design]);
  const thumbs = useMemo(() => STUDIO_TEMPLATES.filter(t => t.category === category).map(t => ({ t, side: studioSides(t.id, textsOnly).front })), [category, textsOnly]);
  const synced = !!inCart && inCart.options?.plantilla === draft.plantilla
    && JSON.stringify(inCart.design ?? null) === JSON.stringify(sanitizeStudioDesign(draft.design));

  const update = (fn: (d: Draft) => Draft) => { setSaved(false); setDraft(fn); };
  const setStyle = (patch: Partial<StudioStyle>) => update(d => {
    const s: StudioStyle = { ...d.design.style, ...patch };
    for (const k of Object.keys(s) as (keyof StudioStyle)[]) if (s[k] === undefined) delete s[k];
    return { ...d, design: { ...d.design, style: Object.keys(s).length ? s : undefined } };
  });
  const setText = (k: keyof StudioDesign, v: string, max: number) => update(d => ({ ...d, design: { ...d.design, [k]: cleanStudioText(v, max) } }));
  const save = () => { saveStudioDesign(PRODUCT, { plantilla: draft.plantilla }, draft.design); setSaved(true); };

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>SmartNFC Studio</p>
          <h1 className={styles.title}>Diseña tu tarjeta NFC</h1>
          <p className={styles.lead}>Elige entre 20 plantillas, ajusta colores, tipografía y textos. Guardamos tu diseño en el carrito y lo confirmamos contigo antes de producir.</p>
        </header>

        <div className={styles.layout}>
          <section className={styles.panel} aria-label="Opciones de diseño">
            {/* Vista previa compacta y fija en móviles */}
            <div className={styles.mobilePreview} aria-hidden="true">
              <CardArt side={face === "front" ? sides.front : sides.back} qrValue={demoUrl} sample className={styles.mobileCard} />
              <div className={styles.flip}>
                <button type="button" tabIndex={-1} aria-pressed={face === "front"} onClick={() => setFace("front")}>Frente</button>
                <button type="button" tabIndex={-1} aria-pressed={face === "back"} onClick={() => setFace("back")}>Reverso</button>
              </div>
            </div>

            <fieldset className={styles.group}>
              <legend>Plantilla <small>{tpl.name}</small></legend>
              <div className={styles.cats} role="tablist" aria-label="Categorías de plantillas">
                {(Object.keys(STUDIO_CATEGORIES) as StudioCategory[]).map(c => (
                  <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}>{STUDIO_CATEGORIES[c]}</button>
                ))}
              </div>
              <div className={styles.thumbs}>
                {thumbs.map(({ t, side }) => (
                  <button key={t.id} type="button" aria-pressed={draft.plantilla === t.id} className={styles.thumb} onClick={() => update(d => ({ ...d, plantilla: t.id }))}>
                    <span inert><CardArt side={side} qrValue={demoUrl} /></span>
                    <span className={styles.thumbName}>{t.name}</span>
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Colores</legend>
              {(["background", "accent", "text"] as const).filter(k => canEdit(tpl, k)).map(k => (
                <div key={k} className={styles.colorRow}>
                  <span className={styles.colorLabel}>{COLOR_LABELS[k]}</span>
                  <input type="color" aria-label={`${COLOR_LABELS[k]}: selector`} value={k === "background" ? colors.background : k === "text" ? colors.text : colors.accent} onChange={e => setStyle({ [k]: e.target.value.toLowerCase() })} />
                  <HexInput label={COLOR_LABELS[k]} value={k === "background" ? colors.background : k === "text" ? colors.text : colors.accent} onChange={v => setStyle({ [k]: v })} />
                </div>
              ))}
              <div className={styles.presets} aria-label="Colores sugeridos para el acento">
                {PRESET_COLORS.map(c => <button key={c} type="button" title={c} aria-label={`Acento ${c}`} aria-pressed={colors.accent === c} style={{ background: c }} onClick={() => setStyle({ accent: c })} />)}
              </div>
              {(style.background || style.accent || style.text) && <button type="button" className={styles.reset} onClick={() => setStyle({ background: undefined, accent: undefined, text: undefined })}><RotateCcw size={14} aria-hidden="true" />Colores de la plantilla</button>}
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Tipografía</legend>
              <div className={styles.seg} role="group" aria-label="Familia tipográfica">
                {(Object.keys(FONT_LABELS) as FontFamily[]).map(f => (
                  <button key={f} type="button" aria-pressed={(style.font ?? tpl.font) === f} style={{ fontFamily: FONT_STACK[f] }} onClick={() => setStyle({ font: f === tpl.font ? undefined : f })}>{FONT_LABELS[f]}</button>
                ))}
              </div>
              <label className={styles.range}>
                <span>Tamaño del nombre <b>{Math.round((style.nameScale ?? 1) * 100)} %</b></span>
                <input type="range" min={NAME_SCALE.min} max={NAME_SCALE.max} step={NAME_SCALE.step} value={style.nameScale ?? 1} onChange={e => { const v = Number(e.target.value); setStyle({ nameScale: v === 1 ? undefined : v }); }} />
              </label>
              <div className={styles.seg} role="group" aria-label="Alineación">
                {(Object.keys(ALIGN_LABELS) as StudioAlign[]).map(a => { const I = ALIGN_ICON[a]; return (
                  <button key={a} type="button" disabled={tpl.fixedAlign} aria-pressed={sides.front.alignment === a} aria-label={ALIGN_LABELS[a]} title={ALIGN_LABELS[a]} onClick={() => setStyle({ align: a === tpl.align ? undefined : a })}><I size={17} aria-hidden="true" /></button>); })}
              </div>
              {tpl.fixedAlign && <p className={styles.hint}>Esta plantilla usa una alineación fija.</p>}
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
              <CardArt side={sides.front} qrValue={demoUrl} label="Frente" title="Frente de la tarjeta" />
              <CardArt side={sides.back} qrValue={demoUrl} sample label="Reverso · QR de muestra" title="Reverso de la tarjeta" />
            </div>
            <p className={styles.qrNote}>El QR de esta vista es solo una muestra. SmartNFC vincula el chip NFC y el QR definitivos a tu perfil al producir la tarjeta.</p>

            {findings.length > 0 && (
              <ul className={styles.findings} aria-label="Revisión del diseño">
                {findings.map(f => <li key={f.message}><AlertTriangle size={16} aria-hidden="true" />{f.message}</li>)}
              </ul>
            )}

            <div className={styles.buy}>
              <div>
                <p className={styles.priceLabel}>Tarjeta NFC personalizada · IVA incluido · el precio no varía según la plantilla</p>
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

/** Código HEX editable: acepta «#abc», «aabbcc» o «#aabbcc» y solo aplica valores válidos. */
function HexInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  const shown = editing ? text : value;
  return (
    <input className={styles.hex} aria-label={`${label}: código HEX`} value={shown} maxLength={7} spellCheck={false} aria-invalid={editing && !normalizeHex(text)}
      onFocus={() => { setText(value); setEditing(true); }} onBlur={() => setEditing(false)}
      onChange={e => { setText(e.target.value); const h = normalizeHex(e.target.value); if (h) onChange(h); }} />
  );
}
