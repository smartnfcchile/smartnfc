// C3b.1 · Plan de resolución de impresión por imagen (módulo puro: navegador y servidor).
// Usa el MISMO dibujador de la vista previa y el PDF para medir, en milímetros, el rectángulo donde se imprime la imagen
// completa (encuadre incluido). De ahí sale el ancho en píxeles necesario:
//  - objetivo: logos a 600 ppp; fotos y diseños propios a 300 ppp; +25 % de margen de reencuadre;
//  - mínimo aceptable: 300 ppp sin margen (bajo eso, revisión humana y fabricación bloqueada).
// Una imagen compartida por varias líneas toma la MAYOR exigencia entre todas. Nunca se amplía: el objetivo se limita al
// tamaño del original.
import { choiceFromOptions, isStudioProduct, studioSides, type StudioDesign, type StudioImageSlot } from "../physical-card/public-design";
import { layoutCard } from "../physical-card/render";

export const PRINT_TARGET_DPI = { logo: 600, photo: 300, art: 300 } as const;
export const MIN_PRINT_DPI = 300;
export const REFRAME_MARGIN = 1.25;
export type ImageKind = keyof typeof PRINT_TARGET_DPI;
const SLOT_KIND: Record<StudioImageSlot, ImageKind> = { logo: "logo", photo: "photo", front: "art", back: "art" };

export type ImagePlan = {
  ref: string; kind: ImageKind; originalWidth: number; originalHeight: number;
  /** Ancho impreso (mm) de la imagen COMPLETA en su uso más exigente. */
  printWidthMm: number;
  /** Ancho a guardar: objetivo con margen, sin superar el original. */
  targetWidth: number;
  /** Ancho mínimo para 300 ppp efectivos (sin margen). */
  minWidth: number;
};
export type PlanLine = { productId: string; options?: Record<string, string>; design: StudioDesign | null };

export function planImages(lines: readonly PlanLine[]): Map<string, ImagePlan> {
  const plans = new Map<string, ImagePlan>();
  for (const l of lines) {
    if (!isStudioProduct(l.productId) || !l.design?.images) continue;
    const kinds = new Map<string, { kind: ImageKind; w: number; h: number }>();
    for (const [slot, img] of Object.entries(l.design.images) as [StudioImageSlot, NonNullable<StudioDesign["images"]>[StudioImageSlot]][]) if (img) kinds.set(img.id, { kind: SLOT_KIND[slot], w: img.w, h: img.h });
    const sides = studioSides(choiceFromOptions(l.options).plantilla, l.design);
    for (const side of [sides.front, sides.back]) {
      for (const s of layoutCard(side, { qrValue: "https://smartnfc.cl", sample: true }).shapes) {
        if (s.t !== "image" || !s.ref || !s.place) continue;
        const k = kinds.get(s.ref);
        if (!k) continue;
        const prev = plans.get(s.ref);
        if (prev && prev.printWidthMm >= s.place.w) continue;
        const target = Math.ceil((s.place.w / 25.4) * PRINT_TARGET_DPI[k.kind] * REFRAME_MARGIN);
        plans.set(s.ref, {
          ref: s.ref, kind: prev?.kind === "logo" || k.kind === "logo" ? "logo" : k.kind, originalWidth: k.w, originalHeight: k.h,
          printWidthMm: s.place.w, targetWidth: Math.min(k.w, Math.max(target, prev?.targetWidth ?? 0)), minWidth: Math.ceil((s.place.w / 25.4) * MIN_PRINT_DPI),
        });
      }
    }
  }
  return plans;
}

/** Resolución efectiva (ppp) de un ancho guardado en su uso más exigente. */
export const effectivePrintDpi = (plan: Pick<ImagePlan, "printWidthMm">, storedWidth: number) => Math.round(storedWidth / (plan.printWidthMm / 25.4));
/** Altura proporcional (sin deformar). */
export const proportionalHeight = (plan: Pick<ImagePlan, "originalWidth" | "originalHeight">, width: number) => Math.max(1, Math.round((width * plan.originalHeight) / plan.originalWidth));
/** Misma proporción que el diseño (tolerancia 0,5 % por redondeo). */
export const sameAspect = (w: number, h: number, ow: number, oh: number) => Math.abs(w / h - ow / oh) <= (ow / oh) * 0.005 + 1 / Math.min(h, oh);
