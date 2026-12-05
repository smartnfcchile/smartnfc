// C3a · Validación de imágenes compartida por el navegador (Studio) y el servidor (originales de pedidos).
// Módulo puro: firma real del archivo y dimensiones desde la cabecera, sin decodificar la imagen.
export type ImageType = "image/png" | "image/jpeg";
export const IMAGE_LIMITS = { maxBytes: 15 * 1024 * 1024, maxSide: 12000, maxPixels: 40_000_000, minSide: 16 } as const;

/** Tipo real por la firma del archivo (no por la extensión ni el tipo declarado). */
export function sniffType(head: Uint8Array): ImageType | null {
  if (head.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => head[i] === b)) return "image/png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  return null;
}
/** Dimensiones desde la cabecera (PNG: IHDR; JPG: primer marcador SOF). Null si la cabecera no es válida. */
export function headerSize(buf: Uint8Array, type: ImageType): { w: number; h: number } | null {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (type === "image/png") return buf.length >= 24 && String.fromCharCode(...buf.subarray(12, 16)) === "IHDR" ? { w: v.getUint32(16), h: v.getUint32(20) } : null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7) || m === 0xff) { i += m === 0xff ? 1 : 2; continue; }
    const len = v.getUint16(i + 2);
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: v.getUint16(i + 5), w: v.getUint16(i + 7) };
    i += 2 + len;
  }
  return null;
}

/** Valida un archivo completo (servidor): tamaño, firma, cabecera y límites. Devuelve null si no es aceptable. */
export function inspectImage(buf: Uint8Array): { type: ImageType; w: number; h: number } | null {
  if (!buf.length || buf.length > IMAGE_LIMITS.maxBytes) return null;
  const type = sniffType(buf);
  if (!type) return null;
  const d = headerSize(buf.subarray(0, Math.min(buf.length, 256 * 1024)), type);
  if (!d || d.w < IMAGE_LIMITS.minSide || d.h < IMAGE_LIMITS.minSide || d.w > IMAGE_LIMITS.maxSide || d.h > IMAGE_LIMITS.maxSide || d.w * d.h > IMAGE_LIMITS.maxPixels) return null;
  return { type, ...d };
}
