// C3b.1 · Validación en servidor de un archivo de imagen de pedido ANTES de marcarlo recibido (solo servidor).
// Capas: cabecera (firma, tamaño y límites, sin decodificar) → huella SHA-256 → sharp con límites de memoria y píxeles:
// metadatos, decodificación real reducida (detecta archivos truncados o dañados) y orientación EXIF.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { IMAGE_LIMITS, inspectImage, orientedSize, type ImageType } from "../images/image-header";

sharp.cache(false);
sharp.concurrency(1);

export type VerifiedImage = { type: ImageType; width: number; height: number; orientation: number; alpha: boolean; bytes: number; sha256: string };
export class ImageVerificationError extends Error { constructor(message: string, readonly status = 415) { super(message); } }

export const sha256Hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function verifyImage(bytes: Uint8Array, expected?: { sha256?: string; type?: string }): Promise<VerifiedImage> {
  const head = inspectImage(bytes);
  if (!head) throw new ImageVerificationError("Solo se aceptan imágenes PNG o JPG válidas de hasta 15 MB.");
  if (expected?.type && expected.type !== head.type) throw new ImageVerificationError("El tipo del archivo no coincide con el declarado.");
  const sha256 = sha256Hex(bytes);
  if (expected?.sha256 && expected.sha256 !== sha256) throw new ImageVerificationError("El archivo llegó alterado o incompleto (huella distinta).", 422);
  const opts = { limitInputPixels: IMAGE_LIMITS.maxPixels, failOn: "error" as const, sequentialRead: true };
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>["metadata"]>>;
  try {
    meta = await sharp(bytes, opts).metadata();
    // Decodificación real a tamaño reducido (memoria acotada): falla si el archivo está truncado o dañado.
    await sharp(bytes, opts).resize(64, 64, { fit: "inside" }).raw().toBuffer();
  } catch { throw new ImageVerificationError("El archivo no es una imagen PNG o JPG válida o está dañado."); }
  if ((meta.format === "png" ? "image/png" : meta.format === "jpeg" ? "image/jpeg" : null) !== head.type) throw new ImageVerificationError("Solo se aceptan imágenes PNG o JPG.");
  if (meta.width !== head.w || meta.height !== head.h) throw new ImageVerificationError("Dimensiones inconsistentes.");
  const orientation = meta.orientation ?? 1;
  const o = orientedSize(head.w, head.h, orientation);
  return { type: head.type, width: o.w, height: o.h, orientation, alpha: !!meta.hasAlpha, bytes: bytes.length, sha256 };
}
