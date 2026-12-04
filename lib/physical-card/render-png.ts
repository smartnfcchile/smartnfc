// C2b.2 · PNG con el dibujador común (navegador): el MISMO SVG que la vista previa y el PDF, rasterizado a 300 ppp
// sobre el lienzo con sangrado. Las imágenes se incrustan desde el ORIGINAL (`originals`, por referencia) o, en diseños
// del editor privado, desde su URL ya publicada. Si una imagen no se puede leer, se informa (nunca se omite en silencio).
import { CANVAS, renderCardSvg, type RenderOptions } from "./render";
import type { CardSideDesign } from "./templates";

const toDataUrl = (b: Blob) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(b); });
const IMG_FIELDS = [["logoUrl", "logoFit"], ["photoUrl", "photoFit"], ["artUrl", "artFit"]] as const;

/** Sustituye las imágenes de una cara por data URLs (original por `ref`, o la URL remota del editor privado). */
export async function inlineImages(side: CardSideDesign, originals: Record<string, Blob> = {}, fetchRemote = false): Promise<{ side: CardSideDesign; missing: string[] }> {
  const out: CardSideDesign = { ...side }, missing: string[] = [];
  for (const [field, fitField] of IMG_FIELDS) {
    const src = out[field];
    if (!src) continue;
    const ref = out[fitField]?.ref;
    try {
      let blob: Blob | null = ref && originals[ref] ? originals[ref] : null;
      if (!blob && fetchRemote && /^https:\/\//.test(src)) { const r = await fetch(src, { mode: "cors", credentials: "omit" }); if (r.ok) blob = await r.blob(); }
      if (!blob && /^data:image\//.test(src)) continue;
      if (!blob || !/^image\/(png|jpeg)$/.test(blob.type)) throw new Error("sin imagen");
      out[field] = await toDataUrl(blob);
    } catch { missing.push(field === "logoUrl" ? "logo" : field === "photoUrl" ? "foto" : "gráfica"); out[field] = ""; }
  }
  return { side: out, missing };
}

/** PNG de una cara a `dpi` (300 por defecto) con sangrado. */
export async function renderCardPng(side: CardSideDesign, opts: RenderOptions & { dpi?: number; originals?: Record<string, Blob>; fetchRemote?: boolean }): Promise<{ blob: Blob; missing: string[] }> {
  const { side: inlined, missing } = await inlineImages(side, opts.originals, opts.fetchRemote);
  const svg = renderCardSvg(inlined, { qrValue: opts.qrValue, sample: opts.sample, view: "bleed", idPrefix: "p" });
  const dpi = opts.dpi ?? 300, w = Math.round((CANVAS.w / 25.4) * dpi), h = Math.round((CANVAS.h / 25.4) * dpi);
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("No se pudo dibujar la tarjeta.")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("No se pudo dibujar la tarjeta.");
    ctx.drawImage(img, 0, 0, w, h);
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, "image/png"));
    if (!blob) throw new Error("No se pudo generar el PNG.");
    return { blob, missing };
  } finally { URL.revokeObjectURL(url); }
}
