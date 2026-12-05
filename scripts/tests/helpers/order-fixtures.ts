// C3a/C3b.1 · Datos ficticios de pedidos e imágenes REALES generadas con sharp (sin archivos externos).
import sharp from "sharp";
import { createHash } from "node:crypto";
import { ORDER_CONSENT_VERSION } from "../../../lib/orders/public";
import { FICTITIOUS_BUYER } from "../../../lib/checkout/buyer";

export const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
/** Foto «de celular»: degradado con ruido (comprime como una foto real). */
export async function photoJpeg(w: number, h: number, opts: { orientation?: number; quality?: number } = {}) {
  const noise = Buffer.alloc(w * h * 3);
  for (let i = 0; i < noise.length; i += 3) { const x = (i / 3) % w, y = Math.floor(i / 3 / w); noise[i] = (x * 255) / w + Math.random() * 40; noise[i + 1] = (y * 255) / h + Math.random() * 40; noise[i + 2] = 120 + Math.random() * 60; }
  let s = sharp(noise, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: opts.quality ?? 92 });
  if (opts.orientation) s = s.withMetadata({ orientation: opts.orientation });
  return new Uint8Array(await s.toBuffer());
}
/** Logo PNG con fondo transparente. */
export async function logoPng(w: number, h: number) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><circle cx="${h / 2}" cy="${h / 2}" r="${h * 0.4}" fill="#0a6fb3"/><text x="${h * 1.1}" y="${h * 0.65}" font-size="${h * 0.5}" font-family="Arial" fill="#0f172a">ACME</text></svg>`;
  return new Uint8Array(await sharp(Buffer.from(svg)).png().toBuffer());
}
export const img = (id: string, w: number, h: number, scale = 1) => ({ id, w, h, scale, x: 0, y: 0 });
export const card = (key: string, plantilla: string, name: string, images?: Record<string, unknown>, quantity = 1) =>
  ({ key, id: "CARD", quantity, options: { plantilla }, design: { name, position: "Cargo ficticio", company: "Empresa Ficticia", ...(images ? { images } : {}) } });
export const orderBody = (over: Record<string, unknown> = {}) => ({
  idempotencyKey: "k".repeat(30), consent: true, consentVersion: ORDER_CONSENT_VERSION, buyer: FICTITIOUS_BUYER,
  items: [
    card("a1", "retrato", "Ana Ficticia", { logo: img("ilogo00001", 900, 300), photo: img("iphoto0001", 1000, 1250) }),
    card("a2", "bandasuperior", "Bruno Ficticio", { logo: img("ilogo00001", 900, 300), photo: img("iphoto0001", 1000, 1250) }),
    card("a3", "circuito", "Carla Ficticia"), card("a4", "marcodorado", "Diego Ficticio"), card("a5", "oscuro", "Eva Ficticia"),
  ],
  ...over,
});
/** Metadatos que declara el navegador para un archivo de producción. */
export const declared = (ref: string, bytes: Uint8Array, type: "image/png" | "image/jpeg", width: number, height: number, originalBytes = bytes.length, variant: "optimized" | "original" = "optimized") =>
  ({ ref, sha256: sha(bytes), type, bytes: bytes.length, width, height, variant, originalBytes });
