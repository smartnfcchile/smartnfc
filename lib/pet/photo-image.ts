import sharp, { type Metadata } from "sharp";
import { optimizeWebp } from "../optimize-webp";
import { PetError } from "./repo";

// Procesamiento de fotografías Pet. Reutiliza optimizeWebp (SmartNFC): valida el contenido real con sharp,
// corrige la orientación EXIF (.rotate()), redimensiona y genera WebP. sharp no copia metadatos al salir
// (sin withMetadata), por lo que EXIF, GPS, XMP e ICC de origen se descartan; se verifica en la salida.
export const PET_PHOTO_MAX_BYTES = 2 * 1024 * 1024;
export const PET_PHOTO_MIN_SIDE = 200;
const MAX_INPUT_PIXELS = 40_000_000;
const ACCEPTED = new Set(["jpeg", "png", "webp", "heif"]); // heif = AVIF (sharp no decodifica HEIC/HEVC)
const LIMITS = { width: 1200, height: 1200, target: 260_000 };

export async function processPetPhoto(input: Buffer): Promise<Buffer> {
  if (!Buffer.isBuffer(input) || input.length === 0) throw new PetError("Selecciona una imagen.");
  if (input.length > PET_PHOTO_MAX_BYTES) throw new PetError("La imagen supera 2 MB.");
  let meta: Metadata;
  try { meta = await sharp(input, { limitInputPixels: MAX_INPUT_PIXELS, failOn: "error" }).metadata(); }
  catch { throw new PetError(heicHint(input) ? HEIC : "El archivo no es una imagen válida (usa JPG, PNG o WebP)."); }
  if (!ACCEPTED.has(meta.format ?? "") || (meta.format === "heif" && meta.compression !== "av1"))
    throw new PetError(heicHint(input) || meta.format === "heif" ? HEIC : "Formato no admitido (usa JPG, PNG o WebP).");
  if ((meta.pages ?? 1) > 1) throw new PetError("No se admiten imágenes animadas.");
  const w = meta.autoOrient?.width ?? meta.width ?? 0, h = meta.autoOrient?.height ?? meta.height ?? 0;
  if (Math.min(w, h) < PET_PHOTO_MIN_SIDE) throw new PetError(`La imagen es muy pequeña (mínimo ${PET_PHOTO_MIN_SIDE} × ${PET_PHOTO_MIN_SIDE} px).`);
  if (w / h > 4 || h / w > 4) throw new PetError("La imagen es demasiado alargada.");
  let out: Buffer;
  try { out = await optimizeWebp(input, LIMITS, [84, 78, 72], MAX_INPUT_PIXELS); }
  catch { throw new PetError("No se pudo procesar la imagen."); }
  const check = await sharp(out).metadata();
  if (check.format !== "webp" || check.exif || check.xmp || check.iptc) throw new PetError("No se pudo procesar la imagen.");
  return out;
}

const HEIC = "Las fotos HEIC no se admiten. En iPhone elige «Más compatible» en Cámara › Formatos o comparte la foto como JPG.";
// Marca ISO BMFF "ftyp" con marcas HEIC/HEIF (no AVIF).
function heicHint(b: Buffer) {
  const brand = b.subarray(8, 12).toString("latin1");
  return b.subarray(4, 8).toString("latin1") === "ftyp" && /^(heic|heix|hevc|hevx|heim|heis|mif1|msf1)$/.test(brand);
}
