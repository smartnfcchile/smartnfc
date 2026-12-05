// C2a/C2b · Editor público de SmartNFC Studio. Plantillas, colores, tipografía y textos sobre el dibujador común
// (CardArt = el mismo SVG que se exporta). Sin sesión, empresa ni server actions.
// El borrador se conserva en este navegador; «Agregar al carrito» guarda plantilla (opción validada por el servidor) y
// diseño (textos y estilo) en una línea de tarjeta. Carritos de C1/C2a (estilo + color) se abren como su plantilla equivalente.
// C2b.2 · Cada línea del carrito se edita por separado (`?linea=`); «Guardar como tarjeta nueva» crea otra línea.
// Logo y foto (plantillas) o gráficas de frente y reverso («Subir mi propio diseño»): originales y copias optimizadas en
// IndexedDB (image-store.ts), nunca en el servidor. Encuadre dentro de las zonas de cada plantilla, sin deformar.
"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, AlignCenter, AlignLeft, AlignRight, CopyPlus, ImagePlus, RotateCcw, ShoppingCart, Trash2 } from "lucide-react";
import CardArt from "../physical-card/CardArt";
import { STORAGE_ERROR, readCartItems, saveStudioDesign, useCartItems } from "../cart/cart-store";
import { ImageError, STUDIO_DRAFT_KEY, importImage, previewUrls, pruneUnusedImages, type ImageKind } from "./image-store";
import { FONT_STACK, layoutCard, type FontFamily, type Rect } from "../../lib/physical-card/render";
import { STUDIO_CATEGORIES, STUDIO_CUSTOM_OPTION, STUDIO_TEMPLATES, type StudioCategory, type StudioColorKey } from "../../lib/physical-card/studio-templates";
import {
  ALIGN_LABELS, FONT_LABELS, IMAGE_SCALE, IMAGE_SLOT_LABELS, NAME_SCALE, PRESET_COLORS, STUDIO_DEFAULT_TEMPLATE, STUDIO_EMPTY_DESIGN, STUDIO_TEXT_FIELDS,
  canEdit, choiceFromOptions, cleanStudioText, effectiveColors, hasPhotoZone, isCustomDesign, isStudioTemplateId, normalizeHex, sanitizeStudioDesign,
  studioFindings, studioSides, templateOf, type StudioAlign, type StudioDesign, type StudioImageSlot, type StudioPlacedImage, type StudioProductId, type StudioStyle,
} from "../../lib/physical-card/public-design";
import type { PrintFinding } from "../../lib/physical-card/validation";
import styles from "./studio.module.css";

const PRODUCT: StudioProductId = "CARD";
const DRAFT_KEY = STUDIO_DRAFT_KEY;
const KIND: Record<StudioImageSlot, ImageKind> = { logo: "logo", photo: "photo", front: "art", back: "art" };
type Draft = { plantilla: string; design: StudioDesign };
const COLOR_LABELS: Record<StudioColorKey, string> = { background: "Fondo", accent: "Acento", text: "Texto" };
const ALIGN_ICON = { left: AlignLeft, center: AlignCenter, right: AlignRight } as const;

function readDraft(): Draft | null {
  try {
    const r = JSON.parse(window.localStorage.getItem(DRAFT_KEY) ?? "null") as { plantilla?: unknown; design?: unknown } | null;
    if (!r) return null;
    return { plantilla: isStudioTemplateId(r.plantilla) || r.plantilla === STUDIO_CUSTOM_OPTION ? r.plantilla as string : STUDIO_DEFAULT_TEMPLATE, design: sanitizeStudioDesign(r.design) ?? STUDIO_EMPTY_DESIGN };
  } catch { return null; }
}

export default function StudioCard({ demoUrl, tiers }: { demoUrl: string; tiers: { label: string; price: string }[] }) {
  const items = useCartItems();
  const [lineKey, setLineKey] = useState<string | null>(null);
  const cardLines = items.filter(i => i.id === PRODUCT);
  const inCart = lineKey ? cardLines.find(i => i.key === lineKey) : undefined;
  const [draft, setDraft] = useState<Draft>({ plantilla: STUDIO_DEFAULT_TEMPLATE, design: STUDIO_EMPTY_DESIGN });
  const [lastTemplate, setLastTemplate] = useState(STUDIO_DEFAULT_TEMPLATE);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [busyZones, setBusyZones] = useState<string[]>([]);
  const [imgState, setImgState] = useState<Partial<Record<StudioImageSlot, { busy?: boolean; error?: string }>>>({});
  const [error, setError] = useState("");
  const [draftFailed, setDraftFailed] = useState(false);
  const [category, setCategory] = useState<StudioCategory>("corporativa");
  const [face, setFace] = useState<"front" | "back">("front");
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState(false);

  // Al abrir: `?linea=` edita esa tarjeta del carrito; `?nueva=1` empieza una tarjeta en blanco; sin parámetros, el
  // borrador de este navegador (o, si no hay borrador y el carrito tiene UNA tarjeta diseñada, esa tarjeta: C2a/C2b.1).
  // Se lee el almacén directamente: durante la hidratación `useCartItems` aún entrega el carrito vacío.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const all = readCartItems().filter(i => i.id === PRODUCT);
    let next = q.get("nueva") ? { plantilla: STUDIO_DEFAULT_TEMPLATE, design: STUDIO_EMPTY_DESIGN } : readDraft();
    let stored = q.get("linea") ? all.find(i => i.key === q.get("linea")) : undefined;
    if (!stored && !next && !q.get("nueva") && all.length === 1 && (all[0].design || all[0].options)) stored = all[0];
    if (stored) {
      setLineKey(stored.key);
      const inCart = stored;
      const { plantilla, legacyAccent } = choiceFromOptions(inCart.options);
      const design = inCart.design ?? STUDIO_EMPTY_DESIGN;
      next = { plantilla, design: legacyAccent && !design.style?.accent ? { ...design, style: { ...design.style, accent: legacyAccent } } : design };
    }
    if (next) { setDraft(next); if (!isCustomDesign(next.plantilla, next.design)) { setCategory(templateOf(next.plantilla).category); setLastTemplate(next.plantilla); } }
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    try { window.localStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); setDraftFailed(false); } catch { setDraftFailed(true); }
  }, [draft, ready]);

  // Copias optimizadas de las imágenes del diseño (URLs locales del navegador).
  const imageIds = Object.values(draft.design.images ?? {}).map(i => i!.id).sort().join(",");
  useEffect(() => {
    if (!imageIds) return;
    let alive = true;
    previewUrls(imageIds.split(",")).then(r => { if (alive) { setUrls(u => ({ ...u, ...r.urls })); setMissing(r.missing); } }).catch(() => { if (alive) setMissing(imageIds.split(",")); });
    return () => { alive = false; };
  }, [imageIds]);

  const custom = isCustomDesign(draft.plantilla, draft.design);
  const tpl = templateOf(custom ? lastTemplate : draft.plantilla);
  const style = draft.design.style ?? {};
  const colors = effectiveColors(tpl, style);
  const sides = useMemo(() => studioSides(draft.plantilla, draft.design, urls), [draft, urls]);

  // Diseño propio: ¿la gráfica tiene contenido bajo las zonas reservadas (QR y NFC)? Se analiza la copia optimizada.
  useEffect(() => {
    if (!custom) return;
    let alive = true;
    const checks = ([["front", sides.front, "nfc"], ["back", sides.back, "qr"]] as const).flatMap(([slot, side, zone]) => {
      const img = draft.design.images?.[slot], url = img && urls[img.id];
      const lc = layoutCard(side, { qrValue: "-", sample: true }), z = lc.zones[zone];
      const shape = lc.shapes.find(s => s.t === "image" && s.place);
      return img && url && z && shape && shape.t === "image" && shape.place ? [zoneBusy(url, shape.place, z).then(b => (b ? slot : null))] : [];
    });
    Promise.all(checks).then(r => { if (alive) setBusyZones(r.filter(Boolean) as string[]); }).catch(() => {});
    return () => { alive = false; };
  }, [custom, sides, urls, draft.design.images]);

  const findings = useMemo<PrintFinding[]>(() => [
    ...(missing.length ? [{ level: "ERROR" as const, message: "Una imagen de este diseño ya no está guardada en este navegador. Vuelve a subirla (el resto del diseño se conserva)." }] : []),
    ...busyZones.map(slot => ({ level: "WARNING" as const, message: `${IMAGE_SLOT_LABELS[slot as StudioImageSlot]}: tiene contenido bajo la zona reservada ${slot === "back" ? "del QR" : "del símbolo NFC"} (naranja). Esa parte quedará cubierta: muévela o deja esa zona libre.` })),
    ...studioFindings(draft.plantilla, draft.design),
  ], [draft, missing, busyZones]);
  const textsOnly = useMemo(() => ({ ...draft.design, style: undefined, mode: undefined }), [draft.design]);
  const thumbs = useMemo(() => STUDIO_TEMPLATES.filter(t => t.category === category).map(t => ({ t, side: studioSides(t.id, textsOnly, urls).front })), [category, textsOnly, urls]);
  const synced = !!inCart && inCart.options?.plantilla === draft.plantilla
    && JSON.stringify(inCart.design ?? null) === JSON.stringify(sanitizeStudioDesign(draft.design));
  const lineNo = inCart ? cardLines.findIndex(i => i.key === inCart.key) + 1 : 0;

  const update = (fn: (d: Draft) => Draft) => { setSaved(false); setError(""); setDraft(fn); };
  const setStyle = (patch: Partial<StudioStyle>) => update(d => {
    const s: StudioStyle = { ...d.design.style, ...patch };
    for (const k of Object.keys(s) as (keyof StudioStyle)[]) if (s[k] === undefined) delete s[k];
    return { ...d, design: { ...d.design, style: Object.keys(s).length ? s : undefined } };
  });
  const setText = (k: keyof StudioDesign, v: string, max: number) => update(d => ({ ...d, design: { ...d.design, [k]: cleanStudioText(v, max) } }));
  const setImage = (slot: StudioImageSlot, img: StudioPlacedImage | null) => update(d => {
    const images = { ...d.design.images };
    if (img) images[slot] = img; else delete images[slot];
    return { ...d, design: { ...d.design, images: Object.keys(images).length ? images : undefined } };
  });
  const pending = useRef<StudioDesign | null>(null);
  pending.current = draft.design;
  const upload = async (slot: StudioImageSlot, file: File) => {
    setImgState(s => ({ ...s, [slot]: { busy: true } }));
    try {
      const ref = await importImage(file, KIND[slot]);
      const prev = draft.design.images?.[slot];
      const x = slot === "logo" ? (sides.front.alignment === "center" ? 0 : sides.front.alignment === "right" ? 1 : -1) : 0;
      setImage(slot, { id: ref.id, w: ref.w, h: ref.h, scale: prev?.scale ?? 1, x: prev?.x ?? x, y: prev?.y ?? 0 });
      setImgState(s => ({ ...s, [slot]: {} }));
      setTimeout(() => pruneUnusedImages(pending.current), 0);
    } catch (e) {
      setImgState(s => ({ ...s, [slot]: { error: e instanceof ImageError ? e.message : "No pudimos procesar la imagen." } }));
    }
  };
  const removeImage = (slot: StudioImageSlot) => { setImage(slot, null); setTimeout(() => pruneUnusedImages(pending.current), 0); };
  const setMode = (toCustom: boolean) => update(d => toCustom
    ? { plantilla: STUDIO_CUSTOM_OPTION, design: { ...d.design, mode: "custom" } }
    : { plantilla: lastTemplate, design: { ...d.design, mode: undefined } });
  const pickTemplate = (id: string) => { setLastTemplate(id); update(d => ({ ...d, plantilla: id })); };
  const save = (asNew = false) => {
    const r = saveStudioDesign(PRODUCT, { plantilla: draft.plantilla }, draft.design, asNew ? null : lineKey);
    if (!r.ok) { setError(r.error); return; }
    setLineKey(r.key); setSaved(true); setError("");
    window.history.replaceState(null, "", `?linea=${encodeURIComponent(r.key)}`);
  };

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>SmartNFC Studio</p>
          <h1 className={styles.title}>Diseña tu tarjeta NFC</h1>
          <p className={styles.lead}>Elige entre 20 plantillas, ajusta colores, tipografía y textos. Guardamos tu diseño en el carrito y lo confirmamos contigo antes de producir.</p>
          {inCart && <p className={styles.editing}>Editando la tarjeta {lineNo} de {cardLines.length} de tu carrito. <Link href="/carrito">Volver al carrito</Link></p>}
        </header>

        <div className={styles.layout}>
          <section className={styles.panel} aria-label="Opciones de diseño">
            {/* Vista previa compacta y fija en móviles */}
            <div className={styles.mobilePreview} aria-hidden="true">
              <CardArt side={face === "front" ? sides.front : sides.back} qrValue={demoUrl} sample className={styles.mobileCard} view={custom ? "bleed" : "trim"} guides={custom} />
              <div className={styles.flip}>
                <button type="button" tabIndex={-1} aria-pressed={face === "front"} onClick={() => setFace("front")}>Frente</button>
                <button type="button" tabIndex={-1} aria-pressed={face === "back"} onClick={() => setFace("back")}>Reverso</button>
              </div>
            </div>

            <div className={styles.seg} role="group" aria-label="Modalidad de diseño">
              <button type="button" aria-pressed={!custom} onClick={() => custom && setMode(false)}>Usar una plantilla</button>
              <button type="button" aria-pressed={custom} onClick={() => !custom && setMode(true)}>Subir mi propio diseño</button>
            </div>

            {custom ? (
            <fieldset className={styles.group}>
              <legend>Tu diseño</legend>
              <p className={styles.hint}>Sube una gráfica para cada cara en PNG o JPG (hasta 15 MB). Medida con sangrado: 91,6 × 60 mm (1082 × 709 px a 300 ppp). En la vista previa: rojo = corte, verde = margen de seguridad, naranja = zonas reservadas para el QR y el símbolo NFC, que agrega SmartNFC. No deformamos tu archivo: si su proporción es distinta, se recorta y tú eliges el encuadre.</p>
              {(["front", "back"] as const).map(slot => <ImageControls key={slot} slot={slot} img={draft.design.images?.[slot]} state={imgState[slot]} onFile={f => upload(slot, f)} onChange={v => setImage(slot, v)} onRemove={() => removeImage(slot)} />)}
              <p className={styles.hint}>Tus archivos quedan guardados solo en este navegador: no se envían a SmartNFC hasta que confirmemos tu pedido.</p>
            </fieldset>
            ) : <>
            <fieldset className={styles.group}>
              <legend>Plantilla <small>{tpl.name}</small></legend>
              <div className={styles.cats} role="tablist" aria-label="Categorías de plantillas">
                {(Object.keys(STUDIO_CATEGORIES) as StudioCategory[]).map(c => (
                  <button key={c} type="button" role="tab" aria-selected={category === c} onClick={() => setCategory(c)}>{STUDIO_CATEGORIES[c]}</button>
                ))}
              </div>
              <div className={styles.thumbs}>
                {thumbs.map(({ t, side }) => (
                  <button key={t.id} type="button" aria-pressed={draft.plantilla === t.id} className={styles.thumb} onClick={() => pickTemplate(t.id)}>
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

            <fieldset className={styles.group}>
              <legend>Logo y foto</legend>
              <ImageControls slot="logo" img={draft.design.images?.logo} state={imgState.logo} onFile={f => upload("logo", f)} onChange={v => setImage("logo", v)} onRemove={() => removeImage("logo")} />
              {hasPhotoZone(draft.plantilla)
                ? <ImageControls slot="photo" img={draft.design.images?.photo} state={imgState.photo} onFile={f => upload("photo", f)} onChange={v => setImage("photo", v)} onRemove={() => removeImage("photo")} />
                : <p className={styles.hint}>Para incluir una foto, elige «Insignia con iniciales» o «Retrato» en Marca personal.{draft.design.images?.photo ? " Tu foto se conserva si vuelves a una de ellas." : ""}</p>}
              <p className={styles.hint}>PNG (admite fondo transparente) o JPG, hasta 15 MB. Quedan guardados solo en este navegador: no se envían a SmartNFC hasta que confirmemos tu pedido.</p>
            </fieldset>
            </>}
          </section>

          <section className={styles.preview} aria-label="Vista previa">
            <div className={styles.cards} inert>
              <CardArt side={sides.front} qrValue={demoUrl} label="Frente" title="Frente de la tarjeta" view={custom ? "bleed" : "trim"} guides={custom} />
              <CardArt side={sides.back} qrValue={demoUrl} sample label="Reverso · QR de muestra" title="Reverso de la tarjeta" view={custom ? "bleed" : "trim"} guides={custom} />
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
              <div className={styles.ctas}>
                <button type="button" className={styles.cta} onClick={() => save()} disabled={!ready || synced}>
                  <ShoppingCart size={19} aria-hidden="true" />
                  {synced ? "Diseño guardado en el carrito" : inCart ? "Guardar cambios en esta tarjeta" : "Agregar al carrito"}
                </button>
                {inCart && <button type="button" className={styles.ctaAlt} onClick={() => save(true)} disabled={!ready}><CopyPlus size={17} aria-hidden="true" />Guardar como tarjeta nueva</button>}
              </div>
              {error && <p className={styles.alert} role="alert">{error}</p>}
              {draftFailed && <p className={styles.alert} role="alert">{STORAGE_ERROR}</p>}
              <p className={styles.status} role="status">
                {saved && synced ? <>Listo. <Link href="/carrito">Ver carrito</Link></> : inCart ? <><Link href="/carrito">Ver carrito</Link> · esta tarjeta: {inCart.quantity} {inCart.quantity === 1 ? "unidad" : "unidades"}</> : "El precio final lo calcula el carrito según la cantidad total de tarjetas."}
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
export function HexInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [text, setText] = useState(value);
  const [editing, setEditing] = useState(false);
  const shown = editing ? text : value;
  return (
    <input className={styles.hex} aria-label={`${label}: código HEX`} value={shown} maxLength={7} spellCheck={false} aria-invalid={editing && !normalizeHex(text)}
      onFocus={() => { setText(value); setEditing(true); }} onBlur={() => setEditing(false)}
      onChange={e => { setText(e.target.value); const h = normalizeHex(e.target.value); if (h) onChange(h); }} />
  );
}

/** Carga, encuadre, reemplazo y eliminación de una imagen. El archivo se valida y guarda en el navegador. */
export function ImageControls({ slot, img, state, onFile, onChange, onRemove, label: labelOverride, range }: {
  slot: StudioImageSlot; img?: StudioPlacedImage; state?: { busy?: boolean; error?: string };
  onFile: (f: File) => void; onChange: (v: StudioPlacedImage) => void; onRemove: () => void;
  /** L2 · Studio Local reutiliza estos controles con su propio rótulo y rango de escala. */
  label?: string; range?: { min: number; max: number };
}) {
  const input = useRef<HTMLInputElement>(null);
  const r = range ?? IMAGE_SCALE[slot], label = labelOverride ?? IMAGE_SLOT_LABELS[slot];
  const set = (patch: Partial<StudioPlacedImage>) => img && onChange({ ...img, ...patch });
  return (
    <div className={styles.imageSlot}>
      <div className={styles.imageHead}>
        <span className={styles.colorLabel}>{label}</span>
        {img && <small>{img.w} × {img.h} px</small>}
        <input ref={input} type="file" accept="image/png,image/jpeg" hidden aria-label={`Archivo: ${label}`} onChange={e => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
        <button type="button" className={styles.reset} disabled={state?.busy} onClick={() => input.current?.click()}><ImagePlus size={15} aria-hidden="true" />{state?.busy ? "Procesando…" : img ? "Reemplazar" : "Subir"}</button>
        {img && <button type="button" className={styles.reset} onClick={onRemove} aria-label={`Quitar ${label.toLowerCase()}`}><Trash2 size={15} aria-hidden="true" />Quitar</button>}
      </div>
      {state?.error && <p className={styles.alert} role="alert">{state.error}</p>}
      {img && <div className={styles.sliders}>
        <label className={styles.range}><span>{slot === "logo" ? "Tamaño" : "Acercar"} <b>{Math.round(img.scale * 100)} %</b></span>
          <input type="range" min={r.min} max={r.max} step={0.05} value={img.scale} onChange={e => set({ scale: Number(e.target.value) })} /></label>
        <label className={styles.range}><span>Horizontal</span><input type="range" min={-1} max={1} step={0.05} value={img.x} onChange={e => set({ x: Number(e.target.value) })} /></label>
        <label className={styles.range}><span>Vertical</span><input type="range" min={-1} max={1} step={0.05} value={img.y} onChange={e => set({ y: Number(e.target.value) })} /></label>
      </div>}
    </div>
  );
}

/** ¿La gráfica tiene contenido (no un fondo liso) dentro de una zona reservada? Analiza la copia optimizada. */
export async function zoneBusy(url: string, place: Rect, zone: Rect): Promise<boolean> {
  const img = new Image();
  await new Promise<void>((ok, ko) => { img.onload = () => ok(); img.onerror = () => ko(new Error("imagen")); img.src = url; });
  const kx = img.naturalWidth / place.w, ky = img.naturalHeight / place.h;
  const sx = (zone.x - place.x) * kx, sy = (zone.y - place.y) * ky, sw = zone.w * kx, sh = zone.h * ky;
  const c = document.createElement("canvas"); c.width = 32; c.height = 32;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) return false;
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, 32, 32);
  const d = ctx.getImageData(0, 0, 32, 32).data;
  let sum = 0, sq = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 16) continue; const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; sum += l; sq += l * l; n++; }
  if (!n) return false;
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean)) > 14;
}
