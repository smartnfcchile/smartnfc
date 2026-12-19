// SmartNFC Core · E1.4 — CUSTODIA de la clave de tarjetas: generación y DOS respaldos cifrados (navegador y Node).
// MANEJA LA CLAVE DE TARJETAS. Solo lo usan las herramientas sin conexión (ceremonia y generador de tarjetas) y las
// pruebas. La aplicación NUNCA lo importa (prueba de aislamiento).
//
// · Clave: 32 bytes aleatorios (crypto.getRandomValues). Huella pública keyId = la de P3c v2 (cardKeyIdFromBytes).
// · Respaldo: AES-256-GCM sobre los 32 bytes; clave de cifrado derivada con PBKDF2-HMAC-SHA256 (600 000 iteraciones,
//   sal aleatoria de 16 bytes) desde una contraseña GENERADA por la herramienta (24 caracteres del alfabeto sin
//   ambigüedades, ≈ 116 bits). Los metadatos del respaldo (keyId, propósito, nombre, fecha, número, parámetros) son
//   datos autenticados: alterarlos impide descifrar. Tras descifrar se recalcula y compara el keyId.
// · La clave de PRODUCCIÓN solo existe cifrada: no hay archivo de clave en claro. El generador de tarjetas la descifra
//   en memoria con la contraseña de un respaldo (CryptoKey no exportable; los bytes se borran).
import { CARD_KEY_FORMAT, cardKeyIdFromBytes, loadCardKeyFile, type LoadedCardKey } from "./card-protocol";
import { PET_CODE_ALPHABET } from "./pet-manifest";
import type { CardKeyPurpose } from "./activation-card";

export const KEY_BACKUP_FORMAT = "smartnfc.activation-card-key-backup";
export const KEY_BACKUP_VERSION = 1;
export const PBKDF2_ITERATIONS = 600_000;
export const PASSPHRASE_LENGTH = 24;

const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const unb64 = (s: string) => { const r = atob(s); const u = new Uint8Array(r.length); for (let i = 0; i < r.length; i++) u[i] = r.charCodeAt(i); return u; };
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
export const sha256Text = async (t: string) => hex(await subtle().digest("SHA-256", enc.encode(t)));

/** Contraseña generada: 24 caracteres del alfabeto de códigos (sin 0/O, 1/I/L…), mostrada en 6 grupos de 4. */
export function generatePassphrase(): string {
  const out: string[] = []; const n = PET_CODE_ALPHABET.length, limit = 256 - (256 % n); const buf = new Uint8Array(64);
  while (out.length < PASSPHRASE_LENGTH) {
    globalThis.crypto.getRandomValues(buf);
    for (const x of buf) if (x < limit && out.length < PASSPHRASE_LENGTH) out.push(PET_CODE_ALPHABET[x % n]); // sin sesgo
  }
  buf.fill(0);
  return out.join("").match(/.{4}/g)!.join("-");
}
/** Se escribe a mano: se ignoran mayúsculas/minúsculas, espacios y guiones. */
export const normalizePassphrase = (p: string) => String(p ?? "").toUpperCase().replace(/[\s-]/g, "");
const validPassphrase = (p: string) => p.length === PASSPHRASE_LENGTH && [...p].every(c => PET_CODE_ALPHABET.includes(c));

type BackupHeader = { format: typeof KEY_BACKUP_FORMAT; version: number; keyId: string; purpose: CardKeyPurpose; label: string; createdAt: string;
  backup: { number: number; of: number }; kdf: { name: "PBKDF2"; hash: "SHA-256"; iterations: number; salt: string }; cipher: { name: "AES-GCM"; iv: string } };
const headerAad = (h: BackupHeader) => enc.encode(JSON.stringify([h.format, h.version, h.keyId, h.purpose, h.label, h.createdAt, h.backup.number, h.backup.of,
  h.kdf.name, h.kdf.hash, h.kdf.iterations, h.kdf.salt, h.cipher.name, h.cipher.iv]));

async function wrappingKey(passphrase: string, salt: Uint8Array, iterations: number, usage: KeyUsage) {
  const base = await subtle().importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, base, { name: "AES-GCM", length: 256 }, false, [usage]);
}

async function encryptBackup(raw: Uint8Array, meta: { keyId: string; purpose: CardKeyPurpose; label: string; createdAt: string }, number: number, passphrase: string) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16)), iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const h: BackupHeader = { format: KEY_BACKUP_FORMAT, version: KEY_BACKUP_VERSION, ...meta, backup: { number, of: 2 },
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations: PBKDF2_ITERATIONS, salt: b64(salt) }, cipher: { name: "AES-GCM", iv: b64(iv) } };
  const k = await wrappingKey(normalizePassphrase(passphrase), salt, PBKDF2_ITERATIONS, "encrypt");
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: headerAad(h) as BufferSource }, k, raw as BufferSource));
  const text = `${JSON.stringify({ ...h, ciphertext: b64(ct),
    aviso: `RESPALDO CIFRADO ${number} DE 2 de la clave de tarjetas ${meta.keyId}. Sin su contraseña no sirve. Guárdalo fuera de línea, separado del otro respaldo y de su contraseña. Nunca lo subas a SmartNFC, correo, nubes ni repositorios.` }, null, 2)}\n`;
  return { number, text, filename: `RESPALDO-${number}-DE-2-CLAVE-TARJETAS-${meta.purpose === "PRODUCTION" ? "PRODUCCION" : "LABORATORIO"}-${meta.keyId}.json`, fileSha256: await sha256Text(text) };
}

export type KeyCeremony = { keyId: string; purpose: CardKeyPurpose; label: string; createdAt: string;
  backups: { number: number; text: string; filename: string; fileSha256: string; passphrase: string }[] };

/**
 * Genera una clave nueva y sus DOS respaldos cifrados, cada uno con su propia contraseña generada. Los bytes de la clave
 * se borran antes de volver: lo único que sale son los dos respaldos (cifrados) y sus contraseñas (para anotar en papel).
 */
export async function createKeyCeremony(input: { purpose: CardKeyPurpose; label: string; now?: Date }): Promise<KeyCeremony> {
  if (input.purpose !== "LAB" && input.purpose !== "PRODUCTION") throw new Error("Propósito de clave inválido.");
  const label = String(input.label ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 80);
  if (label.length < 3) throw new Error("Escribe un nombre para la clave (por ejemplo «Tarjetas SmartNFC 2027»).");
  const raw = globalThis.crypto.getRandomValues(new Uint8Array(32));
  try {
    const meta = { keyId: await cardKeyIdFromBytes(raw), purpose: input.purpose, label, createdAt: (input.now ?? new Date()).toISOString() };
    const p1 = generatePassphrase(), p2 = generatePassphrase();
    if (p1 === p2) throw new Error("Contraseñas repetidas: genera de nuevo.");
    const b1 = await encryptBackup(raw, meta, 1, p1), b2 = await encryptBackup(raw, meta, 2, p2);
    return { ...meta, backups: [{ ...b1, passphrase: p1 }, { ...b2, passphrase: p2 }] };
  } finally { raw.fill(0); }
}

export type BackupInfo = { keyId: string; purpose: CardKeyPurpose; label: string; createdAt: string; number: number; fileSha256: string };

/** Lee los datos públicos de un respaldo (sin descifrar). */
export function readBackupHeader(text: string): BackupHeader & { ciphertext: string } {
  let o: Record<string, unknown>;
  try { o = JSON.parse(String(text ?? "").replace(/^﻿/, "")); } catch { throw new Error("El archivo no es un respaldo de clave válido."); }
  const k = o?.kdf as Record<string, unknown> | undefined, c = o?.cipher as Record<string, unknown> | undefined, b = o?.backup as Record<string, unknown> | undefined;
  if (!o || o.format !== KEY_BACKUP_FORMAT || o.version !== KEY_BACKUP_VERSION) throw new Error("El archivo no es un respaldo de clave de tarjetas.");
  if (typeof o.keyId !== "string" || !/^[0-9a-f]{16}$/.test(o.keyId) || (o.purpose !== "LAB" && o.purpose !== "PRODUCTION") || typeof o.label !== "string" || typeof o.createdAt !== "string")
    throw new Error("Respaldo de clave inválido.");
  if (!b || (b.number !== 1 && b.number !== 2) || b.of !== 2) throw new Error("Número de respaldo inválido.");
  if (!k || k.name !== "PBKDF2" || k.hash !== "SHA-256" || typeof k.iterations !== "number" || k.iterations < PBKDF2_ITERATIONS || k.iterations > 10_000_000 || typeof k.salt !== "string")
    throw new Error("Parámetros de cifrado del respaldo no admitidos.");
  if (!c || c.name !== "AES-GCM" || typeof c.iv !== "string" || typeof o.ciphertext !== "string") throw new Error("Parámetros de cifrado del respaldo no admitidos.");
  return { format: KEY_BACKUP_FORMAT, version: KEY_BACKUP_VERSION, keyId: o.keyId, purpose: o.purpose, label: o.label, createdAt: o.createdAt,
    backup: { number: b.number as number, of: 2 }, kdf: { name: "PBKDF2", hash: "SHA-256", iterations: k.iterations, salt: k.salt },
    cipher: { name: "AES-GCM", iv: c.iv }, ciphertext: o.ciphertext };
}

/** Descifra un respaldo y devuelve sus bytes (el llamador DEBE borrarlos). Contraseña incorrecta o archivo alterado → error. */
async function decryptBackupRaw(text: string, passphrase: string): Promise<{ h: BackupHeader; raw: Uint8Array }> {
  const h = readBackupHeader(text);
  const p = normalizePassphrase(passphrase);
  if (!validPassphrase(p)) throw new Error(`La contraseña del respaldo tiene ${PASSPHRASE_LENGTH} caracteres (6 grupos de 4). Revisa lo anotado.`);
  let raw: Uint8Array;
  try {
    const k = await wrappingKey(p, unb64(h.kdf.salt), h.kdf.iterations, "decrypt");
    raw = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: unb64(h.cipher.iv) as BufferSource, additionalData: headerAad(h) as BufferSource }, k, unb64(h.ciphertext) as BufferSource));
  } catch { throw new Error("No se pudo abrir el respaldo: la contraseña no corresponde a este respaldo o el archivo fue alterado."); }
  if (raw.length !== 32) { raw.fill(0); throw new Error("Respaldo inválido."); }
  if (await cardKeyIdFromBytes(raw) !== h.keyId) { raw.fill(0); throw new Error("La clave recuperada no corresponde a la huella del respaldo: archivo alterado."); }
  return { h, raw };
}

/** Recuperación verificada: abre el respaldo con su contraseña y confirma la huella. No conserva la clave. */
export async function verifyBackup(text: string, passphrase: string): Promise<BackupInfo> {
  const { h, raw } = await decryptBackupRaw(text, passphrase);
  raw.fill(0);
  return { keyId: h.keyId, purpose: h.purpose, label: h.label, createdAt: h.createdAt, number: h.backup.number, fileSha256: await sha256Text(text) };
}

export const isKeyBackup = (text: string) => { try { return JSON.parse(String(text).replace(/^﻿/, ""))?.format === KEY_BACKUP_FORMAT; } catch { return false; } };

/**
 * Carga la clave de tarjetas para GENERAR: desde un respaldo cifrado (con su contraseña) o, solo para LABORATORIO,
 * desde un archivo de clave en claro. Una clave de PRODUCCIÓN en claro se rechaza: solo existe cifrada.
 */
export async function loadCardKey(text: string, passphrase?: string): Promise<LoadedCardKey & { fromBackup: number | null }> {
  if (isKeyBackup(text)) {
    if (!passphrase || !passphrase.trim()) throw new Error("Es un respaldo cifrado: escribe su contraseña.");
    const { h, raw } = await decryptBackupRaw(text, passphrase);
    try {
      const hmac = await subtle().importKey("raw", raw as BufferSource, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return { keyId: h.keyId, purpose: h.purpose, label: h.label.slice(0, 80), createdAt: h.createdAt, hmac, fromBackup: h.backup.number };
    } finally { raw.fill(0); }
  }
  const k = await loadCardKeyFile(text);
  if (k.purpose === "PRODUCTION") throw new Error("Una clave de PRODUCCIÓN solo se usa desde uno de sus respaldos cifrados (ceremonia E1.4), nunca como archivo en claro.");
  return { ...k, fromBackup: null };
}

export { CARD_KEY_FORMAT };
