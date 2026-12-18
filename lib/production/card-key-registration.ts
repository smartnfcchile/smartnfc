// SmartNFC Core · E1.4 — REGISTRO PÚBLICO de una clave de tarjetas (sin secretos).
//
// Lo produce la ceremonia sin conexión (tools/ceremonia-clave) SOLO después de recuperar y verificar los dos
// respaldos cifrados. Contiene únicamente datos públicos: huella de la clave (keyId), propósito, nombre, fecha,
// huellas SHA-256 de los dos archivos de respaldo y la compilación de la herramienta. SmartNFC lo usa para autorizar
// el keyId: nunca recibe la clave, los respaldos ni sus contraseñas.
//
// Módulo puro (servidor y navegador).
import type { CardKeyPurpose } from "./activation-card";

export const KEY_REGISTRATION_FORMAT = "smartnfc.activation-card-key-registration";
export const KEY_REGISTRATION_VERSION = 1;
export const KEY_BACKUP_COUNT = 2;
export const MAX_KEY_REGISTRATION_BYTES = 16 * 1024;

export type KeyRegistration = {
  format: typeof KEY_REGISTRATION_FORMAT; version: number;
  keyId: string; purpose: CardKeyPurpose; label: string; keyCreatedAt: string;
  /** Un registro por respaldo: número (1..2), huella SHA-256 del archivo y hora de su recuperación verificada. */
  backups: { number: number; fileSha256: string; verifiedAt: string }[];
  ceremony: { responsible: string; witness: string; tool: string; toolVersion: string; buildSha256: string };
};

const HEX64 = /^[0-9a-f]{64}$/, HEX16 = /^[0-9a-f]{16}$/;
const isoOk = (s: unknown) => typeof s === "string" && s.length <= 40 && !Number.isNaN(Date.parse(s));
const text = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");

export const serializeKeyRegistration = (r: KeyRegistration) => `${JSON.stringify(r, null, 2)}\n`;

/**
 * Valida un registro público. Exige: formato y versión, keyId de 16 hex, propósito, los DOS respaldos (números 1 y 2,
 * huellas distintas) verificados, y que no contenga material secreto (ninguna cadena de 64 hex fuera de las huellas
 * declaradas ni campos de clave o contraseña).
 */
export function parseKeyRegistration(raw: string): { ok: true; value: KeyRegistration } | { ok: false; error: string } {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "Archivo de registro vacío." };
  if (raw.length > MAX_KEY_REGISTRATION_BYTES) return { ok: false, error: "Archivo de registro demasiado grande." };
  let o: Record<string, unknown>;
  try { o = JSON.parse(raw.replace(/^﻿/, "")); } catch { return { ok: false, error: "El archivo no es un registro de clave válido (JSON)." }; }
  if (!o || typeof o !== "object") return { ok: false, error: "Registro de clave inválido." };
  if ("key" in o || "ciphertext" in o || "passphrase" in o || "contrasena" in o)
    return { ok: false, error: "Ese archivo contiene material secreto (clave o respaldo): no se sube a SmartNFC." };
  if (o.format !== KEY_REGISTRATION_FORMAT || o.version !== KEY_REGISTRATION_VERSION) return { ok: false, error: "No es un registro público de clave de tarjetas (formato o versión)." };
  if (typeof o.keyId !== "string" || !HEX16.test(o.keyId)) return { ok: false, error: "Huella de la clave (keyId) inválida." };
  if (o.purpose !== "LAB" && o.purpose !== "PRODUCTION") return { ok: false, error: "Propósito de la clave inválido." };
  if (!isoOk(o.keyCreatedAt)) return { ok: false, error: "Fecha de creación de la clave inválida." };
  const label = text(o.label, 80);
  if (label.length < 3) return { ok: false, error: "Falta el nombre de la clave." };
  const b = Array.isArray(o.backups) ? o.backups as Record<string, unknown>[] : [];
  if (b.length !== KEY_BACKUP_COUNT) return { ok: false, error: `El registro debe acreditar ${KEY_BACKUP_COUNT} respaldos verificados.` };
  const backups = b.map(x => ({ number: Number(x?.number), fileSha256: String(x?.fileSha256 ?? ""), verifiedAt: String(x?.verifiedAt ?? "") }));
  if (backups.map(x => x.number).sort().join(",") !== "1,2") return { ok: false, error: "Los respaldos deben ser el N.º 1 y el N.º 2." };
  if (backups.some(x => !HEX64.test(x.fileSha256) || !isoOk(x.verifiedAt))) return { ok: false, error: "Huella o fecha de verificación de un respaldo inválida." };
  if (backups[0].fileSha256 === backups[1].fileSha256) return { ok: false, error: "Los dos respaldos son el mismo archivo: se requieren dos respaldos distintos." };
  const c = (o.ceremony ?? {}) as Record<string, unknown>;
  const ceremony = { responsible: text(c.responsible, 80), witness: text(c.witness, 80), tool: text(c.tool, 80), toolVersion: text(c.toolVersion, 20), buildSha256: String(c.buildSha256 ?? "") };
  if (ceremony.responsible.length < 3) return { ok: false, error: "Falta el responsable de la ceremonia." };
  if (!HEX64.test(ceremony.buildSha256)) return { ok: false, error: "Falta la huella de compilación de la herramienta de ceremonia." };
  const value: KeyRegistration = { format: KEY_REGISTRATION_FORMAT, version: KEY_REGISTRATION_VERSION, keyId: o.keyId, purpose: o.purpose,
    label, keyCreatedAt: String(o.keyCreatedAt), backups: backups.sort((x, y) => x.number - y.number), ceremony };
  // Ninguna otra cadena hexadecimal larga (posible clave) fuera de las huellas declaradas.
  const allowed = new Set([...value.backups.map(x => x.fileSha256), value.ceremony.buildSha256]);
  for (const m of raw.matchAll(/[0-9a-fA-F]{40,}/g)) if (!allowed.has(m[0].toLowerCase())) return { ok: false, error: "El registro contiene datos no reconocidos (posible material secreto): no se acepta." };
  return { ok: true, value };
}
