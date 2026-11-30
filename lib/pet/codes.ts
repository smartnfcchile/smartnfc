import { createHmac, randomInt } from "node:crypto";

// Sin caracteres ambiguos (0/O, 1/I/L, U/V) para códigos impresos.
const ALPHABET = "ABCDEFGHJKMNPQRSTWXYZ23456789";
// Tokens públicos nuevos: 27 símbolos de 29 ≈ 131 bits (mínimo exigido: 128).
export const PUBLIC_CODE_LENGTH = 27;
// Códigos ficticios de 12 símbolos (≈58 bits) emitidos antes de la etapa 5: se siguen resolviendo
// mientras se revisa su transición; ya no se generan.
export const LEGACY_PUBLIC_CODE_LENGTH = 12;
export const ACTIVATION_CODE_LENGTH = 16; // ≈78 bits: privado, de un solo uso

export function randomCode(length: number) {
  let code = "";
  for (let i = 0; i < length; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "");

// Forma válida de un código público (sin consultar la base): evita búsquedas con entradas arbitrarias.
export const isPublicCodeShape = (code: string) =>
  (code.length === PUBLIC_CODE_LENGTH || code.length === LEGACY_PUBLIC_CODE_LENGTH) && [...code].every(c => ALPHABET.includes(c));

// El código privado nunca se guarda en claro: HMAC-SHA256 con un pepper del servidor.
export function hashActivationCode(code: string) {
  const pepper = process.env.PET_ACTIVATION_PEPPER;
  if (!pepper || pepper.length < 32) throw new Error("PET_ACTIVATION_PEPPER no está configurado.");
  return createHmac("sha256", pepper).update(normalizeCode(code)).digest("hex");
}
