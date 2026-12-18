// SmartNFC Core · P3c — tarjeta de activación: QR de conciliación y manifiesto PÚBLICO de tarjetas.
//
// Módulo puro y SIN SECRETOS (servidor, navegador y generador fuera de línea).
//  · El QR de conciliación de la tarjeta contiene «SNFCCARD2:<código>». No es una URL, no contiene el código público
//    ni el privado y no sirve para activar: el flujo de activación solo acepta código público + código privado.
//  · El código de conciliación se DERIVA fuera de línea (v2: clave de tarjetas + código privado; ver
//    lib/production/card-kit.ts, que nunca se importa desde la aplicación). SmartNFC solo guarda su SHA-256.
//  · El manifiesto de tarjetas solo lleva: lote, derivación (versión, huella y propósito de la clave), número de
//    fabricación, código público, número de tarjeta y SHA-256. Nunca la clave ni códigos privados.
import { looksPrivate, PET_CODE_ALPHABET, PET_PUBLIC_CODE_LENGTH, sha256Hex } from "./pet-manifest";

export const CARD_DERIVATION_VERSION = 2;
export const CARD_QR_PREFIX = `SNFCCARD${CARD_DERIVATION_VERSION}:`;
const OBSOLETE_QR_PREFIX = /^SNFCCARD\d+:/;
export type CardKeyPurpose = "LAB" | "PRODUCTION";
export const CARD_CODE_LENGTH = 26; // 29^26 ≈ 2^126
export const CARD_MANIFEST_FORMAT = "smartnfc.activation-card-manifest";
export const CARD_MANIFEST_VERSION = 2;
export const MAX_CARDS = 5000;
export const MAX_CARD_MANIFEST_BYTES = 2 * 1024 * 1024;
const ACTIVATION_CODE_LENGTH = 16;

const inAlphabet = (s: string) => [...s].every(c => PET_CODE_ALPHABET.includes(c));
export const isCardCode = (s: string) => s.length === CARD_CODE_LENGTH && inAlphabet(s);
export const cardQrText = (code: string) => `${CARD_QR_PREFIX}${code}`;

export type CardScan =
  | { kind: "CARD"; code: string }
  | { kind: "PET_URL" } // se escaneó el QR de la chapita (o una URL SmartNFC) en lugar de la tarjeta
  | { kind: "LOOKS_PRIVATE" } // parece un código privado de activación: no se procesa ni se registra
  | { kind: "OBSOLETE" } // tarjeta de una derivación retirada: no válida
  | { kind: "INVALID" };

/** Clasifica lo leído en la tarjeta. Nunca devuelve ni registra un posible código privado. */
export function parseCardScan(text: unknown): CardScan {
  if (typeof text !== "string" || !text || text.length > 200) return { kind: "INVALID" };
  const t = text.trim();
  if (t.startsWith(CARD_QR_PREFIX)) {
    const code = t.slice(CARD_QR_PREFIX.length);
    return isCardCode(code) ? { kind: "CARD", code } : { kind: "INVALID" };
  }
  if (OBSOLETE_QR_PREFIX.test(t)) return { kind: "OBSOLETE" };
  if (/^https?:\/\//i.test(t) && /\/pet\//i.test(t)) return { kind: "PET_URL" };
  const bare = t.toUpperCase().replace(/[\s-]/g, "");
  if (bare.length === ACTIVATION_CODE_LENGTH && inAlphabet(bare)) return { kind: "LOOKS_PRIVATE" };
  return { kind: "INVALID" };
}

/** SHA-256 (hex) con prefijo de dominio del código de conciliación. Es lo único que guarda SmartNFC. */
export const reconcileSha256 = (code: string) => sha256Hex(`smartnfc.card.v${CARD_DERIVATION_VERSION}|${code}`);

// ─── Manifiesto público de tarjetas ──────────────────────────────────────────────────────────────────────
export type CardManifestKind = "INITIAL" | "REPLACEMENT";
export type CardEntry = { serial: number; publicCode: string; cardSeq: number; reconcileSha256: string };
export type CardDerivation = { version: number; keyId: string; keyPurpose: CardKeyPurpose };
export type CardManifest = {
  format: typeof CARD_MANIFEST_FORMAT; version: number; kind: CardManifestKind; derivation: CardDerivation;
  batch: { ref: string }; productionManifestSha256: string; generatedAt: string; cards: CardEntry[]; sha256: string;
};

export function canonicalCardText(m: Omit<CardManifest, "sha256">) {
  const cards = [...m.cards].sort((a, b) => a.serial - b.serial || a.cardSeq - b.cardSeq)
    .map(c => ({ serial: c.serial, publicCode: c.publicCode, cardSeq: c.cardSeq, reconcileSha256: c.reconcileSha256 }));
  return JSON.stringify({ format: m.format, version: m.version, kind: m.kind,
    derivation: { version: m.derivation.version, keyId: m.derivation.keyId, keyPurpose: m.derivation.keyPurpose }, batch: { ref: m.batch.ref },
    productionManifestSha256: m.productionManifestSha256, generatedAt: m.generatedAt, cards });
}

export async function buildCardManifest(input: Omit<CardManifest, "sha256" | "format" | "version">): Promise<CardManifest> {
  const base = { format: CARD_MANIFEST_FORMAT, version: CARD_MANIFEST_VERSION, ...input } as Omit<CardManifest, "sha256">;
  return { ...base, cards: JSON.parse(canonicalCardText(base)).cards, sha256: await sha256Hex(canonicalCardText(base)) };
}

export const serializeCardManifest = (m: CardManifest) => `${JSON.stringify(m, null, 2)}\n`;

export type CardManifestParse = { ok: true; value: CardManifest } | { ok: false; errors: string[] };
const HEX64 = /^[0-9a-f]{64}$/;

/** Valida forma, unicidad e integridad (SHA-256). Rechaza cualquier archivo que parezca contener códigos privados. */
export async function parseCardManifest(input: string, opts: { approvedSha256?: string } = {}): Promise<CardManifestParse> {
  const errors: string[] = [];
  if (typeof input !== "string" || !input.trim()) return { ok: false, errors: ["Manifiesto vacío."] };
  if (input.length > MAX_CARD_MANIFEST_BYTES) return { ok: false, errors: ["Manifiesto demasiado grande."] };
  if (looksPrivate(input) || /privad|activationCode|codigo_privado/i.test(input))
    return { ok: false, errors: ["El archivo parece contener códigos privados de activación. No se procesa: importa solo el manifiesto público de tarjetas."] };
  let raw: unknown;
  try { raw = JSON.parse(input); } catch { return { ok: false, errors: ["El manifiesto no es JSON válido."] }; }
  const m = raw as Partial<CardManifest>;
  if (m?.format === CARD_MANIFEST_FORMAT && m.version !== CARD_MANIFEST_VERSION)
    return { ok: false, errors: ["Manifiesto de tarjetas de una versión retirada: genera de nuevo las tarjetas con la clave de tarjetas (derivación v2)."] };
  if (m?.format !== CARD_MANIFEST_FORMAT) return { ok: false, errors: ["Formato de manifiesto de tarjetas no reconocido."] };
  const d = m.derivation as Partial<CardDerivation> | undefined;
  if (!d || d.version !== CARD_DERIVATION_VERSION || typeof d.keyId !== "string" || !/^[0-9a-f]{16}$/.test(d.keyId) || (d.keyPurpose !== "LAB" && d.keyPurpose !== "PRODUCTION"))
    errors.push("Derivación inválida: falta la versión, la huella o el propósito de la clave.");
  if (m.kind !== "INITIAL" && m.kind !== "REPLACEMENT") errors.push("Tipo de manifiesto inválido.");
  if (typeof m.batch?.ref !== "string" || !/^[A-Z0-9-]{6,60}$/.test(m.batch.ref)) errors.push("Referencia de lote inválida.");
  if (typeof m.productionManifestSha256 !== "string" || !HEX64.test(m.productionManifestSha256)) errors.push("Huella del manifiesto de producción inválida.");
  if (typeof m.generatedAt !== "string" || Number.isNaN(Date.parse(m.generatedAt))) errors.push("Fecha de generación inválida.");
  if (!Array.isArray(m.cards) || !m.cards.length || m.cards.length > MAX_CARDS) errors.push(`El manifiesto debe tener entre 1 y ${MAX_CARDS} tarjetas.`);
  if (typeof m.sha256 !== "string" || !HEX64.test(m.sha256)) errors.push("Huella SHA-256 del manifiesto inválida.");
  if (errors.length) return { ok: false, errors };
  const serials = new Set<string>(), hashes = new Set<string>();
  for (const [i, c] of m.cards!.entries()) {
    const at = `Tarjeta ${i + 1}`;
    if (!c || typeof c !== "object" || Object.keys(c).sort().join() !== "cardSeq,publicCode,reconcileSha256,serial") { errors.push(`${at}: campos inválidos.`); continue; }
    if (!Number.isInteger(c.serial) || c.serial < 1 || c.serial > 99999) errors.push(`${at}: número de fabricación inválido.`);
    if (typeof c.publicCode !== "string" || c.publicCode.length !== PET_PUBLIC_CODE_LENGTH || !inAlphabet(c.publicCode)) errors.push(`${at}: código público inválido.`);
    if (!Number.isInteger(c.cardSeq) || c.cardSeq < 1 || c.cardSeq > 99) errors.push(`${at}: número de tarjeta inválido.`);
    if (typeof c.reconcileSha256 !== "string" || !HEX64.test(c.reconcileSha256)) errors.push(`${at}: huella de conciliación inválida.`);
    if (serials.has(`${c.serial}`)) errors.push(`${at}: unidad repetida.`); serials.add(`${c.serial}`);
    if (hashes.has(c.reconcileSha256)) errors.push(`${at}: código de conciliación repetido.`); hashes.add(c.reconcileSha256);
  }
  if (m.kind === "INITIAL" && m.cards!.some(c => c.cardSeq !== 1)) errors.push("Un manifiesto inicial solo contiene tarjetas número 1.");
  if (m.kind === "REPLACEMENT" && (m.cards!.length !== 1 || m.cards![0].cardSeq < 2)) errors.push("Un manifiesto de reposición contiene exactamente una tarjeta con número 2 o superior.");
  if (errors.length) return { ok: false, errors };
  const { sha256, ...rest } = m as CardManifest;
  const actual = await sha256Hex(canonicalCardText(rest));
  if (actual !== sha256) return { ok: false, errors: ["La huella SHA-256 no coincide con el contenido: el manifiesto fue alterado."] };
  if (opts.approvedSha256 !== undefined && opts.approvedSha256.trim().toLowerCase() !== sha256)
    return { ok: false, errors: ["La huella aprobada no coincide con la del manifiesto."] };
  return { ok: true, value: m as CardManifest };
}
