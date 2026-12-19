// SmartNFC Core · P3c — KIT FUERA DE LÍNEA de tarjetas de activación. MANEJA CÓDIGOS PRIVADOS Y LA CLAVE DE TARJETAS.
//
// Solo lo usa scripts/production/activation-cards.mts, en el equipo del propietario y sin red. La aplicación
// (app/, server actions, lib/production/reconcile.ts) NUNCA lo importa: lo comprueba una prueba automática.
//
// Derivación v2 (vigente): código de conciliación de 26 caracteres =
//   base29( HMAC-SHA256( clave = CLAVE DE TARJETAS (256 bits, fuera de línea),
//                        mensaje = "smartnfc.card.v2|<código público>|<n.º tarjeta>|<SHA-256 del código privado normalizado>" ) )
//  · La seguridad no depende de la entropía del código privado (≈ 78 bits): sin la clave, el QR de una tarjeta no sirve
//    como oráculo para adivinar el código privado ni para fabricar tarjetas.
//  · La correspondencia con el código privado impreso sigue garantizada por construcción y se audita con CSV + clave.
//  · Clave versionada: cada manifiesto declara keyId (huella pública de la clave) y propósito (LAB / PRODUCTION).
//    Una clave LAB solo genera tarjetas FICTICIAS; una clave PRODUCTION nunca genera tarjetas ficticias.
// La derivación v1 (solo con el código privado) quedó retirada antes de imprimir tarjetas comerciales.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { normalizeCode } from "../pet/codes";
import { CARD_CODE_LENGTH, CARD_DERIVATION_VERSION, type CardKeyPurpose } from "./activation-card";
import { CARD_KEY_FORMAT } from "./card-protocol";
import { PET_CODE_ALPHABET, PET_PUBLIC_CODE_LENGTH } from "./pet-manifest";

// El CSV privado y el PDF de tarjetas viven en módulos isomórficos compartidos con el generador gráfico (E1.3).
export { CARD_KEY_FORMAT, PRIVATE_CSV_HEADER, parsePrivateCsv, type PrivateRow } from "./card-protocol";
export { groupCode, renderCardsPdf, type PrintCard } from "./card-pdf";

export type CardKey = { keyId: string; purpose: CardKeyPurpose; key: Buffer; createdAt: string; label: string };

/** Huella pública de la clave (16 hex). Identifica la clave sin revelarla. */
export const cardKeyId = (key: Buffer) => createHash("sha256").update("smartnfc.card-key-id|").update(key).digest("hex").slice(0, 16);

/** Crea una clave nueva (CSPRNG, 256 bits). El archivo resultante es SECRETO: custodia fuera de línea, dos copias cifradas. */
export function createCardKey(purpose: CardKeyPurpose, label: string): { key: CardKey; fileText: string } {
  if (purpose !== "LAB" && purpose !== "PRODUCTION") throw new Error("Propósito de clave inválido.");
  const raw = randomBytes(32); const createdAt = new Date().toISOString();
  const key: CardKey = { keyId: cardKeyId(raw), purpose, key: raw, createdAt, label: label.slice(0, 80) };
  return { key, fileText: `${JSON.stringify({ format: CARD_KEY_FORMAT, version: 1, keyId: key.keyId, purpose, label: key.label, createdAt,
    key: raw.toString("hex"), aviso: "SECRETO. No subir a SmartNFC, Vercel, correo ni repositorios. Custodia fuera de línea." }, null, 2)}\n` };
}

export function parseCardKey(text: string): CardKey {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text); } catch { throw new Error("Archivo de clave inválido."); }
  if (o.format !== CARD_KEY_FORMAT || o.version !== 1 || typeof o.key !== "string" || !/^[0-9a-f]{64}$/.test(o.key)) throw new Error("Archivo de clave inválido.");
  if (o.purpose !== "LAB" && o.purpose !== "PRODUCTION") throw new Error("Propósito de clave inválido.");
  const key = Buffer.from(o.key, "hex");
  if (o.keyId !== cardKeyId(key)) throw new Error("La huella de la clave no coincide: archivo alterado.");
  return { keyId: o.keyId as string, purpose: o.purpose, key, createdAt: String(o.createdAt ?? ""), label: String(o.label ?? "") };
}

/** Deriva (v2) el código de conciliación de una tarjeta: clave de tarjetas + código público + n.º de tarjeta + código privado. */
export function deriveCardCode(k: CardKey, activationCode: string, publicCode: string, cardSeq: number): string {
  const act = normalizeCode(activationCode);
  if (act.length !== 16) throw new Error("Código privado con forma inválida.");
  if (publicCode.length !== PET_PUBLIC_CODE_LENGTH) throw new Error("Código público con forma inválida.");
  if (!Number.isInteger(cardSeq) || cardSeq < 1 || cardSeq > 99) throw new Error("Número de tarjeta inválido.");
  const actHash = createHash("sha256").update(act).digest("hex");
  const mac = createHmac("sha256", k.key).update(`smartnfc.card.v${CARD_DERIVATION_VERSION}|${publicCode}|${cardSeq}|${actHash}`).digest();
  let n = BigInt(`0x${mac.toString("hex")}`); const base = BigInt(PET_CODE_ALPHABET.length);
  let out = "";
  for (let i = 0; i < CARD_CODE_LENGTH; i++) { out += PET_CODE_ALPHABET[Number(n % base)]; n /= base; }
  return out;
}
