// L2 · SmartNFC Studio Local (/studio/local): diseño de soportes de acrílico Mini, Standard y XL sobre el dibujador
// común (lib/physical-local/design.ts → mismo SVG que el archivo). Reutiliza los controles de imagen, el almacén local
// (IndexedDB: original + copia optimizada) y los estilos de Studio. Sin sesión, servidor ni compra (L3): el borrador
// queda en este navegador. Medidas industriales provisionales: se indican como tales.
// L3 · «Agregar al carrito» con cantidad: cada diseño es una línea independiente (`?linea=` edita una línea; `?nueva=1`
// empieza un soporte en blanco). Los precios los calcula el servidor; comprar no activa Local Pro.
"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CopyPlus, Info, RotateCcw, ShoppingCart } from "lucide-react";
import { STORAGE_ERROR, readCartItems, saveLocalDesign, useCartItems } from "../cart/cart-store";
import { isLocalProduct, localDraftOf } from "../../lib/physical-local/order";
import { HexInput, ImageControls, zoneBusy } from "./StudioCard";
import { ImageError, importImage, previewUrls, pruneUnusedImages } from "./image-store";
import {
  LOCAL_DRAFT_KEY, LOCAL_EMPHASIS, LOCAL_EMPTY, LOCAL_FONTS, LOCAL_FORMATS, LOCAL_IMAGE_LABELS, LOCAL_IMAGE_SCALE, LOCAL_OBJECTIVES, LOCAL_PROVISIONAL, LOCAL_SLOT_KIND, LOCAL_STYLES, LOCAL_SUPPORT_IDS, LOCAL_TEXT_LIMITS, LOCAL_TITLE_SIZES,
  LOGO_MIN_CONTRAST, artPixels, contrastRatio, effectiveLocalColors, luminance, layoutLocal, localFormatOf, localImageDpi, localTemplateOf, renderLocalSvg, sanitizeLocalDraft,
  type LocalColors, type LocalDesign, type LocalDraft, type LocalEmphasis, type LocalImageSlot, type LocalOrientation, type LocalPlacedImage, type LocalSupportId, type LocalTemplateId,
} from "../../lib/physical-local/design";
import { MIN_PRINT_DPI, PRINT_TARGET_DPI } from "../../lib/orders/image-plan";
import { PRESET_COLORS, cleanStudioText, type StudioImageSlot } from "../../lib/physical-card/public-design";
import styles from "./studio.module.css";

const COLOR_LABELS: Record<keyof LocalColors, string> = { background: "Fondo", accent: "Acento", text: "Texto" };
// Los controles de imagen de Studio usan los nombres de las zonas de tarjeta; aquí solo cambian rótulo y rango.
const AS_CARD_SLOT: Record<LocalImageSlot, StudioImageSlot> = { logo: "logo", photo: "photo", art: "front" };
const FIELD_ERROR: Record<string, string> = {
  layout: "Los textos no caben junto al QR en este soporte: acórtalos, quita una línea o elige un título más pequeño.",
  nfc: "El rótulo del NFC se achicó para caber.",
  title: "El título se achicó al máximo y aun así se recorta: acórtalo.", subtitle: "La bajada se recorta: acórtala.",
  business: "El nombre del local se recorta: acórtalo.", line: "Una línea de contacto se recorta: acórtala.", cta: "El llamado se recorta: acórtalo.",
};

function LocalArt({ draft, urls, qrValue, guides, label, className }: { draft: LocalDraft; urls: Record<string, string>; qrValue: string; guides?: boolean; label?: string; className?: string }) {
  const f = localFormatOf(draft.support, draft.orientation);
  const id = useId().replace(/[^a-zA-Z0-9]/g, ""); // recortes (clipPath) con id único por vista: miniaturas y vista principal conviven
  const svg = useMemo(() => renderLocalSvg(draft, { qrValue, sample: true, urls, view: guides ? "bleed" : "trim", guides, idPrefix: `l${id}` }), [draft, urls, qrValue, guides, id]);
  const [w, h] = guides ? [f.trimW + f.bleed * 2, f.trimH + f.bleed * 2] : [f.trimW, f.trimH];
  return (
    <figure className={className} style={{ margin: 0 }}>
      {label && <figcaption style={{ textAlign: "center", fontSize: 10, fontWeight: 700, letterSpacing: ".2em", textTransform: "uppercase", color: "#64748b", marginBottom: 8 }}>{label}</figcaption>}
      <div style={{ aspectRatio: `${w} / ${h}`, width: "100%", borderRadius: 6, overflow: "hidden", boxShadow: "0 18px 40px #08183a2e", lineHeight: 0 }}
        dangerouslySetInnerHTML={{ __html: svg.replace("<svg ", '<svg width="100%" height="100%" ') }} />
    </figure>
  );
}

export default function StudioLocal({ demoUrl, prices }: { demoUrl: string; prices: Record<LocalSupportId, string> & { pack3: string; pack5: string } }) {
  const [draft, setDraft] = useState<LocalDraft>(LOCAL_EMPTY);
  const [ready, setReady] = useState(false);
  const [draftFailed, setDraftFailed] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string[]>([]);
  const [busyZones, setBusyZones] = useState<string[]>([]);
  const [guides, setGuides] = useState(false);
  const [imgState, setImgState] = useState<Partial<Record<LocalImageSlot, { busy?: boolean; error?: string }>>>({});

  const [lineKey, setLineKey] = useState<string | null>(null);
  const [qty, setQty] = useState(1);
  const [cartMsg, setCartMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const cartItems = useCartItems();
  const inCart = lineKey ? cartItems.find(i => i.key === lineKey && isLocalProduct(i.id)) : undefined;
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const line = q.get("linea") ? readCartItems().find(i => i.key === q.get("linea") && isLocalProduct(i.id)) : undefined;
    if (line && isLocalProduct(line.id)) { setDraft(localDraftOf(line.id, line.options, line.local ?? {})); setLineKey(line.key); setQty(line.quantity); }
    else if (q.get("nueva")) setDraft(d => ({ ...LOCAL_EMPTY, support: d.support }));
    else try { const raw = window.localStorage.getItem(LOCAL_DRAFT_KEY); if (raw) setDraft(sanitizeLocalDraft(JSON.parse(raw))); } catch { /* borrador dañado: se empieza de cero */ }
    setReady(true);
  }, []);
  useEffect(() => { setCartMsg(null); }, [draft]);
  const addToCart = (asNew = false) => {
    const r = saveLocalDesign(draft, { key: asNew ? null : lineKey, quantity: qty });
    if (!r.ok) { setCartMsg({ ok: false, text: r.error }); return; }
    setLineKey(r.key);
    window.history.replaceState(null, "", `?linea=${encodeURIComponent(r.key)}`);
    setTimeout(() => setCartMsg({ ok: true, text: asNew || !lineKey ? "Soporte agregado al carrito." : "Cambios guardados en el carrito." }), 0);
  };
  useEffect(() => {
    if (!ready) return;
    try { window.localStorage.setItem(LOCAL_DRAFT_KEY, JSON.stringify(draft)); setDraftFailed(false); } catch { setDraftFailed(true); }
  }, [draft, ready]);

  const imageIds = Object.values(draft.design.images ?? {}).map(i => i!.id).sort().join(",");
  useEffect(() => {
    if (!imageIds) return;
    let alive = true;
    previewUrls(imageIds.split(",")).then(r => { if (alive) { setUrls(u => ({ ...u, ...r.urls })); setMissing(r.missing); } }).catch(() => { if (alive) setMissing(imageIds.split(",")); });
    return () => { alive = false; };
  }, [imageIds]);

  const tpl = localTemplateOf(draft.plantilla), format = localFormatOf(draft.support, draft.orientation);
  const colors = effectiveLocalColors(tpl, draft.design);
  const layout = useMemo(() => layoutLocal(draft, { qrValue: demoUrl, sample: true, urls }), [draft, demoUrl, urls]);
  const dpis = useMemo(() => localImageDpi(draft), [draft]);

  // Diseño propio: ¿la gráfica tiene contenido bajo las zonas reservadas del QR o del NFC?
  useEffect(() => {
    const art = draft.design.images?.art, url = art && urls[art.id];
    const shape = layout.shapes.find(s => s.t === "image" && s.place);
    if (!tpl.custom || !url || !shape || shape.t !== "image" || !shape.place) { setBusyZones([]); return; }
    let alive = true;
    const place = shape.place;
    Promise.all((["qr", "nfc"] as const).map(z => zoneBusy(url, place, layout.zones[z]!).then(b => (b ? z : null))))
      .then(r => { if (alive) setBusyZones(r.filter(Boolean) as string[]); }).catch(() => {});
    return () => { alive = false; };
  }, [tpl.custom, layout, urls, draft.design.images]);

  // Contraste del logo contra el fondo: luminancia media de sus píxeles visibles (copia de vista previa, 24 × 24).
  const [logoLum, setLogoLum] = useState<number | null>(null);
  const logoUrl = draft.design.images?.logo ? urls[draft.design.images.logo.id] : undefined;
  useEffect(() => {
    if (!logoUrl || tpl.custom) { setLogoLum(null); return; }
    let alive = true;
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement("canvas"); cv.width = cv.height = 24;
      const cx = cv.getContext("2d"); if (!cx || !alive) return;
      cx.drawImage(img, 0, 0, 24, 24);
      const px = cx.getImageData(0, 0, 24, 24).data; let sum = 0, n = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { sum += luminance(`#${[px[i], px[i + 1], px[i + 2]].map(v => v.toString(16).padStart(2, "0")).join("")}`); n++; }
      setLogoLum(n ? sum / n : null);
    };
    img.src = logoUrl;
    return () => { alive = false; };
  }, [logoUrl, tpl.custom]);
  const lowContrast = logoLum !== null && contrastRatio(logoLum, luminance(colors.background)) < LOGO_MIN_CONTRAST;

  const findings = useMemo(() => {
    const out: { level: "ERROR" | "WARNING"; message: string }[] = [];
    if (missing.length) out.push({ level: "ERROR", message: "Una imagen de este diseño ya no está guardada en este navegador. Vuelve a subirla (el resto del diseño se conserva)." });
    for (const f of new Set(layout.issues.map(i => i.field))) out.push({ level: "WARNING", message: FIELD_ERROR[f] ?? "Un texto se recorta: acórtalo." });
    for (const d of dpis) {
      const target = PRINT_TARGET_DPI[LOCAL_SLOT_KIND[d.slot]];
      if (d.dpi < MIN_PRINT_DPI) out.push({ level: "WARNING", message: `${LOCAL_IMAGE_LABELS[d.slot]}: ${d.dpi} ppp a este tamaño (${Math.round(d.printWidthMm)} mm de ancho en el soporte ${format.label}). Para imprimir nítido se recomiendan ${MIN_PRINT_DPI} ppp${target > MIN_PRINT_DPI ? ` (ideal ${target})` : ""}: ${d.slot === "logo" ? "sube un archivo más grande o achica el logo" : "sube un archivo con más resolución"}.` });
    }
    for (const z of busyZones) out.push({ level: "WARNING", message: `Tu gráfica tiene contenido bajo la zona reservada ${z === "qr" ? "del QR" : "del NFC"} (naranja). Esa parte quedará cubierta: muévela o deja esa zona libre.` });
    if (lowContrast) out.push({ level: "WARNING", message: "Tu logo tiene poco contraste con el color de fondo y puede no verse bien: cambia el fondo o sube una versión del logo en otro color." });
    if (tpl.custom && !draft.design.images?.art) out.push({ level: "WARNING", message: "Sube tu gráfica completa para el soporte." });
    return out;
  }, [missing, layout, dpis, busyZones, tpl.custom, draft.design.images, format.label, lowContrast]);

  const update = (fn: (d: LocalDraft) => LocalDraft) => setDraft(fn);
  const setDesign = (patch: Partial<LocalDesign>) => update(d => ({ ...d, design: { ...d.design, ...patch } }));
  const setColor = (k: keyof LocalColors, v: string | undefined) => update(d => {
    const c = { ...d.design.colors, [k]: v };
    if (!v) delete c[k];
    return { ...d, design: { ...d.design, colors: Object.keys(c).length ? c : undefined } };
  });
  const setImage = (slot: LocalImageSlot, img: LocalPlacedImage | null) => update(d => {
    const images = { ...d.design.images };
    if (img) images[slot] = img; else delete images[slot];
    return { ...d, design: { ...d.design, images: Object.keys(images).length ? images : undefined } };
  });
  const pending = useRef(draft);
  pending.current = draft;
  const prune = () => setTimeout(() => pruneUnusedImages(null), 0); // el borrador Local ya se protege en image-store
  const upload = async (slot: LocalImageSlot, file: File) => {
    setImgState(s => ({ ...s, [slot]: { busy: true } }));
    try {
      const ref = await importImage(file, LOCAL_SLOT_KIND[slot]);
      const prev = pending.current.design.images?.[slot];
      setImage(slot, { id: ref.id, w: ref.w, h: ref.h, scale: prev?.scale ?? 1, x: prev?.x ?? 0, y: prev?.y ?? 0 });
      setImgState(s => ({ ...s, [slot]: {} }));
      prune();
    } catch (e) {
      setImgState(s => ({ ...s, [slot]: { error: e instanceof ImageError ? e.message : "No pudimos procesar la imagen." } }));
    }
  };
  const slots: LocalImageSlot[] = tpl.custom ? ["art"] : tpl.photo ? ["logo", "photo"] : ["logo"];
  const textField = (k: "business" | "title" | "subtitle" | "cta", label: string) => (
    <label key={k} className={styles.field}>
      <span>{label}</span>
      <input value={draft.design[k] ?? (k === "business" ? "" : tpl[k])} maxLength={LOCAL_TEXT_LIMITS[k]} autoComplete="off" onChange={e => setDesign({ [k]: cleanStudioText(e.target.value, LOCAL_TEXT_LIMITS[k]) })} />
    </label>
  );
  const px = artPixels(format);
  const showGuides = guides || !!tpl.custom;
  const pickTemplate = (id: LocalTemplateId) => update(d => ({ ...d, plantilla: id }));
  const seg = <T extends string>(label: string, value: T, items: readonly { id: T; name: string }[], on: (v: T) => void) => (
    <div className={styles.seg} role="group" aria-label={label}>
      {items.map(i => <button key={i.id} type="button" aria-pressed={value === i.id} onClick={() => on(i.id)}>{i.name}</button>)}
    </div>
  );

  return (
    <div className={styles.page}>
      <div className={styles.inner}>
        <header className={styles.head}>
          <p className={styles.eyebrow}>SmartNFC Studio · Locales</p>
          <h1 className={styles.title}>Diseña tu soporte de acrílico</h1>
          {inCart && <p className={styles.editing}>Editando un soporte de tu carrito ({inCart.quantity} {inCart.quantity === 1 ? "unidad" : "unidades"}). <Link href="/carrito">Volver al carrito</Link></p>}
          <p className={styles.lead}>Elige el tamaño, una plantilla para tu objetivo y personaliza textos, colores, logo y fotos. Cada soporte lleva su QR y su chip NFC, que SmartNFC vincula a tu Punto Inteligente.</p>
        </header>

        <div className={styles.layout}>
          <section className={styles.panel} aria-label="Opciones de diseño">
            <div className={styles.mobilePreview} aria-hidden="true">
              <LocalArt draft={draft} urls={urls} qrValue={demoUrl} guides={showGuides} className={styles.mobileCard} />
            </div>

            <fieldset className={styles.group}>
              <legend>Tamaño <small>{format.sizeLabel}</small></legend>
              <div className={styles.seg} role="group" aria-label="Tamaño del soporte">
                {LOCAL_SUPPORT_IDS.map(id => <button key={id} type="button" aria-pressed={draft.support === id} onClick={() => update(d => ({ ...d, support: id }))}>{LOCAL_FORMATS[id].label} · {LOCAL_FORMATS[id].sizeLabel}</button>)}
              </div>
              <div style={{ marginTop: 8 }}>{seg<LocalOrientation>("Orientación", draft.orientation ?? "vertical", [{ id: "vertical", name: "Vertical" }, { id: "horizontal", name: "Horizontal" }], o => update(d => ({ ...d, orientation: o })))}</div>
              {draft.orientation === "horizontal" && <p className={styles.hint}>Orientación horizontal: disponibilidad por confirmar con el fabricante.</p>}
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Objetivo <small>{LOCAL_OBJECTIVES.find(o => o.id === tpl.objective)!.name}</small></legend>
              <div className={styles.chips} role="group" aria-label="Objetivo del soporte">
                {LOCAL_OBJECTIVES.map(o => <button key={o.id} type="button" className={styles.chip} aria-pressed={tpl.objective === o.id} onClick={() => { pickTemplate(`${o.id}-${tpl.style}` as LocalTemplateId); if (o.custom) setGuides(true); }}>{o.name}</button>)}
              </div>
              <p className={styles.hint}>{tpl.description}</p>
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Estilo <small>{tpl.styleName}</small></legend>
              <div className={styles.thumbs} style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))", clear: "both" }}>
                {LOCAL_STYLES.map(st => {
                  const id = `${tpl.objective}-${st.id}` as LocalTemplateId;
                  return (
                    <button key={id} type="button" aria-pressed={draft.plantilla === id} className={styles.thumb} onClick={() => pickTemplate(id)}>
                      <span inert><LocalArt draft={{ ...draft, plantilla: id, design: { ...draft.design, colors: undefined, font: undefined } }} urls={urls} qrValue={demoUrl} /></span>
                      <span className={styles.thumbName}>{st.name}</span>
                    </button>
                  );
                })}
              </div>
            </fieldset>

            <fieldset className={styles.group}>
              <legend>Distribución <small>{LOCAL_EMPHASIS.find(e => e.id === (draft.design.emphasis ?? "nfc"))!.name}</small></legend>
              {seg<LocalEmphasis>("Distribución NFC y QR", draft.design.emphasis ?? "nfc", LOCAL_EMPHASIS, v => setDesign({ emphasis: v === "nfc" ? undefined : v }))}
              <p className={styles.hint} style={{ marginTop: 8 }}>{(draft.design.emphasis ?? "nfc") === "qr" ? "El QR es el protagonista y el NFC queda como alternativa." : "El NFC es el protagonista: «Acerca tu celular aquí» marca la zona del chip. El QR queda como alternativa, con tamaño de lectura asegurado."}</p>
            </fieldset>

            {tpl.custom ? (
              <fieldset className={styles.group}>
                <legend>Tu diseño</legend>
                <p className={styles.hint}>Sube tu gráfica en PNG o JPG (hasta 15 MB). Medida con sangrado: {format.trimW + format.bleed * 2} × {format.trimH + format.bleed * 2} mm ({px.w} × {px.h} px a 300 ppp). En la vista previa: rojo = corte, verde = margen de seguridad, naranja = zonas reservadas para el QR y el NFC, que agrega SmartNFC. No deformamos tu archivo: si su proporción es distinta, se recorta y tú eliges el encuadre.</p>
                <ImageControls slot="front" label={LOCAL_IMAGE_LABELS.art} range={LOCAL_IMAGE_SCALE.art} img={draft.design.images?.art} state={imgState.art} onFile={f => upload("art", f)} onChange={v => setImage("art", v)} onRemove={() => { setImage("art", null); prune(); }} />
              </fieldset>
            ) : <>
              <fieldset className={styles.group}>
                <legend>Colores</legend>
                {(["background", "accent", "text"] as const).map(k => (
                  <div key={k} className={styles.colorRow}>
                    <span className={styles.colorLabel}>{COLOR_LABELS[k]}</span>
                    <input type="color" aria-label={`${COLOR_LABELS[k]}: selector`} value={colors[k]} onChange={e => setColor(k, e.target.value.toLowerCase())} />
                    <HexInput label={COLOR_LABELS[k]} value={colors[k]} onChange={v => setColor(k, v)} />
                  </div>
                ))}
                <div className={styles.presets} aria-label="Colores sugeridos para el acento">
                  {PRESET_COLORS.map(c => <button key={c} type="button" title={c} aria-label={`Acento ${c}`} aria-pressed={colors.accent === c} style={{ background: c }} onClick={() => setColor("accent", c)} />)}
                </div>
                {draft.design.colors && <button type="button" className={styles.reset} onClick={() => setDesign({ colors: undefined })}><RotateCcw size={14} aria-hidden="true" />Colores de la plantilla</button>}
              </fieldset>

              <fieldset className={styles.group}>
                <legend>Tipografía <small>{LOCAL_FONTS.find(f => f.id === (draft.design.font ?? tpl.font))!.name}</small></legend>
                {seg("Tipografía", draft.design.font ?? tpl.font, LOCAL_FONTS, f => setDesign({ font: f === tpl.font ? undefined : f }))}
                <p className={styles.hint} style={{ marginTop: 10 }}>Tamaño del título</p>
                {seg("Tamaño del título", draft.design.titleSize ?? "m", LOCAL_TITLE_SIZES, v => setDesign({ titleSize: v === "m" ? undefined : v }))}
              </fieldset>

              <fieldset className={styles.group}>
                <legend>Textos del soporte</legend>
                {textField("business", "Nombre del local")}
                {textField("title", "Título")}
                {textField("subtitle", "Bajada")}
                {tpl.lines && [0, 1, 2].map(i => (
                  <label key={i} className={styles.field}>
                    <span>Línea de contacto {i + 1}</span>
                    <input value={draft.design.lines?.[i] ?? ""} maxLength={LOCAL_TEXT_LIMITS.line} placeholder={["WhatsApp", "Horario", "Dirección"][i]} autoComplete="off"
                      onChange={e => { const lines = [...(draft.design.lines ?? ["", "", ""])]; lines[i] = cleanStudioText(e.target.value, LOCAL_TEXT_LIMITS.line); setDesign({ lines }); }} />
                  </label>
                ))}
                {(draft.design.emphasis ?? "nfc") === "qr" && textField("cta", "Llamado del QR")}
                <button type="button" className={styles.reset} onClick={() => setDesign({ title: undefined, subtitle: undefined, cta: undefined })}><RotateCcw size={14} aria-hidden="true" />Textos de la plantilla</button>
              </fieldset>
            </>}

            {!tpl.custom && (
              <fieldset className={styles.group}>
                <legend>Logo{tpl.photo ? " y foto" : ""}</legend>
                {slots.map(slot => (
                  <ImageControls key={slot} slot={AS_CARD_SLOT[slot]} label={LOCAL_IMAGE_LABELS[slot]} range={LOCAL_IMAGE_SCALE[slot]} img={draft.design.images?.[slot]} state={imgState[slot]}
                    onFile={f => upload(slot, f)} onChange={v => setImage(slot, v)} onRemove={() => { setImage(slot, null); prune(); }} />
                ))}
                {!tpl.photo && draft.design.images?.photo && <p className={styles.hint}>Tu foto se conserva si vuelves a «Promociones».</p>}
              </fieldset>
            )}
            <p className={styles.hint}>PNG (admite fondo transparente) o JPG, hasta 15 MB. Tus archivos quedan guardados solo en este navegador.</p>
          </section>

          <section className={styles.preview} aria-label="Vista previa">
            <div className={styles.cards} style={{ gridTemplateColumns: `minmax(0, ${format.orientation === "horizontal" ? 520 : 340}px)`, justifyContent: "center" }} inert>
              <LocalArt draft={draft} urls={urls} qrValue={demoUrl} guides={showGuides} label={`Soporte ${format.label} · ${format.sizeLabel} · QR de muestra`} />
            </div>
            <div className={styles.priceHero}>
              <div><span>Soporte {format.label} · {format.sizeLabel}</span><b>{prices[draft.support]}</b><small>Pago único · IVA incluido{draft.support === "LOCAL_MINI" ? ` · Pack 3: ${prices.pack3} · Pack 5: ${prices.pack5}` : ""}</small></div>
              <label className={styles.toggle}><input type="checkbox" checked={showGuides} disabled={!!tpl.custom} onChange={e => setGuides(e.target.checked)} />Mostrar guías de fabricación</label>
            </div>
            <p className={styles.qrNote}>El QR de esta vista es solo una muestra.{showGuides ? " Rojo: corte · verde: margen de seguridad · naranja: zonas del QR y del chip NFC." : ""} SmartNFC vincula el QR y el NFC definitivos a tu Punto Inteligente al producir el soporte.</p>

            {findings.length > 0 && (
              <ul className={styles.findings} aria-label="Revisión del diseño">
                {findings.map(f => <li key={f.message}><AlertTriangle size={16} aria-hidden="true" />{f.message}</li>)}
              </ul>
            )}

            <details className={styles.specs}>
              <summary><Info size={16} aria-hidden="true" />Especificaciones técnicas (provisionales)</summary>
              <dl>
                <dt>Medida final</dt><dd>{format.trimW} × {format.trimH} mm ({format.orientation === "horizontal" ? "horizontal" : "vertical"})</dd>
                <dt>Con sangrado</dt><dd>{format.trimW + format.bleed * 2} × {format.trimH + format.bleed * 2} mm · {px.w} × {px.h} px a 300 ppp</dd>
                <dt>Margen de seguridad</dt><dd>{format.safe} mm desde el corte</dd>
                <dt>Resolución</dt><dd>{PRINT_TARGET_DPI.photo} ppp para fotos y gráficas; {PRINT_TARGET_DPI.logo} ppp ideal para logos</dd>
              </dl>
              <p><b>Por confirmar con el fabricante:</b></p>
              <ul>{LOCAL_PROVISIONAL.map(p => <li key={p}>{p}.</li>)}</ul>
            </details>

            <div className={styles.buy}>
              <div>
                <p className={styles.priceLabel}>Todos los formatos · pago único · IVA incluido</p>
                <ul className={styles.tiers}>
                  {LOCAL_SUPPORT_IDS.map(id => <li key={id}><span>{LOCAL_FORMATS[id].label}</span><b>{prices[id]}</b></li>)}
                  <li><span>Pack 3 Mini</span><b>{prices.pack3}</b></li>
                  <li><span>Pack 5 Mini</span><b>{prices.pack5}</b></li>
                </ul>
              </div>
              <div className={styles.ctas}>
                <label className={styles.qtyRow}>Cantidad de este diseño
                  <span className={styles.qtyStep}>
                    <button type="button" aria-label="Quitar una unidad" disabled={qty <= 1} onClick={() => setQty(q => Math.max(1, q - 1))}>−</button>
                    <input type="number" inputMode="numeric" min={1} max={999} value={qty} aria-label="Cantidad" onChange={e => setQty(Math.max(1, Math.min(999, Number.parseInt(e.target.value, 10) || 1)))} />
                    <button type="button" aria-label="Agregar una unidad" disabled={qty >= 999} onClick={() => setQty(q => Math.min(999, q + 1))}>+</button>
                  </span>
                </label>
                <button type="button" className={styles.cta} onClick={() => addToCart()} disabled={!ready}><ShoppingCart size={18} aria-hidden="true" />{inCart ? "Guardar cambios en el carrito" : "Agregar al carrito"}</button>
                {inCart && <button type="button" className={styles.ctaAlt} onClick={() => addToCart(true)} disabled={!ready}><CopyPlus size={17} aria-hidden="true" />Guardar como soporte nuevo</button>}
              </div>
              <p className={styles.status} role="status">{cartMsg ? <>{cartMsg.ok ? cartMsg.text : <span role="alert">{cartMsg.text === STORAGE_ERROR ? STORAGE_ERROR : cartMsg.text}</span>} <Link href="/carrito">Ver carrito</Link></> : draft.support === "LOCAL_MINI" ? "Los packs de 3 y 5 Mini se aplican solos sobre el total de Mini del carrito, aunque tengan diseños distintos. El precio final lo calcula SmartNFC." : "El precio final lo calcula SmartNFC en el carrito."}</p>
              {draftFailed && <p className={styles.alert} role="alert">No pudimos guardar tu diseño en este navegador (almacenamiento lleno o bloqueado). Si cierras la página, se perderá.</p>}
            </div>
            <p className={styles.fine}>Funciona con una licencia SmartNFC Local Pro activa, que se contrata aparte: comprar el soporte no activa ni cobra una suscripción. La instalación presencial se cotiza por separado.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
