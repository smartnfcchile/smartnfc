// SmartNFC Core · P3c v2 — NÚCLEO ISOMÓRFICO del protocolo de tarjetas de activación (navegador y Node, sin node:*).
// MANEJA LA CLAVE DE TARJETAS Y CÓDIGOS PRIVADOS.
//
// Lo usan solo el generador fuera de línea (scripts/production/activation-cards.mts vía card-kit.ts) y el generador
// gráfico E1.3 (tools/generador-tarjetas). La aplicación (app/, server actions, reconcile.ts) NUNCA lo importa: lo
// comprueba una prueba automática.
//
// Es la MISMA derivación v2 de card-kit.ts (no la sustituye), implementada con WebCrypto:
//   código de conciliación (26 car.) = base29( HMAC-SHA256( clave de tarjetas,
//     "smartnfc.card.v2|<código público>|<n.º tarjeta>|<SHA-256 hex del código privado normalizado>" ) )
// Vectores fijos y comparación masiva con card-kit.ts en scripts/tests/production-card-generator.test.ts.
import { CARD_CODE_LENGTH, CARD_DERIVATION_VERSION, type CardKeyPurpose } from "./activation-card";
import { PET_CODE_ALPHABET, PET_PUBLIC_CODE_LENGTH, splitCsv } from "./pet-manifest";

export const CARD_KEY_FORMAT = "smartnfc.activation-card-key";
export const PRIVATE_CSV_HEADER = ["lote", "identificacion", "codigo_publico", "codigo_privado", "tipo"] as const;
export const ACTIVATION_CODE_LENGTH = 16;

/** Misma regla que normalizeCode de lib/pet/codes.ts (que usa node:crypto y no puede cargarse en el navegador). */
export const normalizeActivationCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "");

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const sha256HexBytes = async (data: Uint8Array) => hex(await subtle().digest("SHA-256", data as BufferSource));

/** Huella pública de la clave (16 hex): SHA-256("smartnfc.card-key-id|" ‖ clave). Igual que cardKeyId de card-kit.ts. */
export async function cardKeyIdFromBytes(raw: Uint8Array) {
  const prefix = enc.encode("smartnfc.card-key-id|");
  const all = new Uint8Array(prefix.length + raw.length); all.set(prefix); all.set(raw, prefix.length);
  const id = (await sha256HexBytes(all)).slice(0, 16);
  all.fill(0);
  return id;
}

/** Clave cargada para generar: la clave HMAC queda como CryptoKey NO exportable; los bytes en claro se borran. */
export type LoadedCardKey = { keyId: string; purpose: CardKeyPurpose; label: string; createdAt: string; hmac: CryptoKey };

/** Valida el archivo de clave (mismas reglas y mensajes que parseCardKey de card-kit.ts) y lo carga sin conservar la clave en claro. */
export async function loadCardKeyFile(text: string): Promise<LoadedCardKey> {
  let o: Record<string, unknown>;
  try { o = JSON.parse(text.replace(/^﻿/, "")); } catch { throw new Error("Archivo de clave inválido."); }
  if (!o || typeof o !== "object" || o.format !== CARD_KEY_FORMAT || o.version !== 1 || typeof o.key !== "string" || !/^[0-9a-f]{64}$/.test(o.key))
    throw new Error("Archivo de clave inválido.");
  if (o.purpose !== "LAB" && o.purpose !== "PRODUCTION") throw new Error("Propósito de clave inválido.");
  const raw = new Uint8Array(32);
  for (let i = 0; i < 32; i++) raw[i] = parseInt((o.key as string).slice(i * 2, i * 2 + 2), 16);
  try {
    if (o.keyId !== await cardKeyIdFromBytes(raw)) throw new Error("La huella de la clave no coincide: archivo alterado.");
    const hmac = await subtle().importKey("raw", raw as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return { keyId: o.keyId as string, purpose: o.purpose, label: String(o.label ?? "").slice(0, 80), createdAt: String(o.createdAt ?? ""), hmac };
  } finally { raw.fill(0); }
}

/** Deriva (v2) el código de conciliación de una tarjeta. Idéntico a deriveCardCode de card-kit.ts. */
export async function deriveCardCodeV2(k: LoadedCardKey, activationCode: string, publicCode: string, cardSeq: number): Promise<string> {
  const act = normalizeActivationCode(activationCode);
  if (act.length !== ACTIVATION_CODE_LENGTH) throw new Error("Código privado con forma inválida.");
  if (publicCode.length !== PET_PUBLIC_CODE_LENGTH) throw new Error("Código público con forma inválida.");
  if (!Number.isInteger(cardSeq) || cardSeq < 1 || cardSeq > 99) throw new Error("Número de tarjeta inválido.");
  const actHash = await sha256HexBytes(enc.encode(act));
  const mac = await subtle().sign("HMAC", k.hmac, enc.encode(`smartnfc.card.v${CARD_DERIVATION_VERSION}|${publicCode}|${cardSeq}|${actHash}`));
  let n = BigInt(`0x${hex(mac)}`); const base = BigInt(PET_CODE_ALPHABET.length);
  let out = "";
  for (let i = 0; i < CARD_CODE_LENGTH; i++) { out += PET_CODE_ALPHABET[Number(n % base)]; n /= base; }
  return out;
}

export type PrivateRow = { ref: string; label: string; publicCode: string; activationCode: string; kind: string };

/** Lee el CSV privado entregado al crear el lote. Ignora líneas de aviso (# …). Nunca lo registra ni lo copia. */
export function parsePrivateCsv(text: string): { ok: true; rows: PrivateRow[] } | { ok: false; error: string } {
  const rows = splitCsv(text.replace(/^﻿/, ""));
  if ("error" in rows) return { ok: false, error: rows.error };
  const data = rows.filter(r => r.cells.some(c => c.trim()) && !r.cells[0].startsWith("#"));
  const header = data.shift()?.cells.map(c => c.trim());
  if (!header || PRIVATE_CSV_HEADER.some((h, i) => header[i] !== h)) return { ok: false, error: "Encabezado del CSV privado no reconocido." };
  const out: PrivateRow[] = []; const seen = new Set<string>();
  for (const r of data) {
    const [ref, label, publicCode, activationCode, kind] = r.cells.map(c => c.trim());
    if (publicCode?.length !== PET_PUBLIC_CODE_LENGTH || normalizeActivationCode(activationCode ?? "").length !== ACTIVATION_CODE_LENGTH) return { ok: false, error: `Fila ${r.line}: códigos con forma inválida.` };
    if (seen.has(publicCode)) return { ok: false, error: `Fila ${r.line}: código público repetido.` };
    seen.add(publicCode); out.push({ ref, label: label ?? "", publicCode, activationCode: normalizeActivationCode(activationCode), kind });
  }
  return { ok: true, rows: out };
}
