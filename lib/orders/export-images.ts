// C3b.2 · Imágenes de una exportación bajo demanda.
// - Solo se leen del almacenamiento los archivos que dibuja la línea (y cada archivo una sola vez).
// - Para el PNG, cada imagen se reduce al tamaño que ocupa impresa a 300 ppp antes de incrustarla: el SVG intermedio
//   ya no carga originales de varios MB (librsvg rechaza XML de más de ~10 MB). Nunca se amplía, se conserva el
//   formato (PNG con transparencia, JPG) y el original almacenado no se modifica. PDF y SVG siguen usando el original.
import sharp from "sharp";
import type { Shape } from "../physical-card/render";

export const EXPORT_DPI = 300;
const pxOf = (mm: number) => Math.ceil((mm / 25.4) * EXPORT_DPI);

/** Ids de imagen declarados en un diseño (tarjeta o soporte): sirven para trazar el dibujo antes de leer archivos. */
export function designImageIds(design: { images?: Record<string, { id?: unknown } | undefined> } | null | undefined): string[] {
  return [...new Set(Object.values(design?.images ?? {}).flatMap(i => (typeof i?.id === "string" ? [i.id] : [])))];
}

/** Tamaño en píxeles (a 300 ppp) que necesita cada imagen dibujada: el rectángulo completo que ocupa la imagen
 *  colocada (encuadre incluido), el mayor si aparece más de una vez. Solo las imágenes que la línea dibuja. */
export function imageNeeds(shapes: readonly Shape[]): Map<string, { w: number; h: number }> {
  const out = new Map<string, { w: number; h: number }>();
  for (const s of shapes) {
    if (s.t !== "image" || !s.ref) continue;
    const r = s.place ?? s;
    const prev = out.get(s.ref);
    out.set(s.ref, { w: Math.max(prev?.w ?? 0, pxOf(r.w)), h: Math.max(prev?.h ?? 0, pxOf(r.h)) });
  }
  return out;
}

/** Versión para rasterizar: cabe en `need` sin ampliar; mismo formato; conserva orientación y perfil de color. */
export async function rasterVariant(bytes: Uint8Array, type: "png" | "jpeg", need: { w: number; h: number }): Promise<Uint8Array> {
  const m = await sharp(bytes).metadata();
  const upright = (m.orientation ?? 1) >= 5; // EXIF 5–8: ancho y alto intercambiados al mostrarla
  const w = upright ? m.height : m.width, h = upright ? m.width : m.height;
  if (!w || !h || (w <= need.w && h <= need.h)) return bytes; // ya es suficiente: no se toca
  // Cubre `need` en ambos ejes (la colocación ya respeta la proporción), sin pasar del original.
  const k = Math.max(need.w / w, need.h / h);
  if (k >= 1) return bytes;
  const s = sharp(bytes).rotate().resize({ width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)), fit: "fill" }).keepIccProfile();
  return new Uint8Array(await (type === "png" ? s.png({ compressionLevel: 6 }) : s.jpeg({ quality: 92, chromaSubsampling: "4:4:4" })).toBuffer());
}
