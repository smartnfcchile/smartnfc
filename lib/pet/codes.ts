import { createHmac, randomInt } from "node:crypto";

// Sin caracteres ambiguos (0/O, 1/I/L, U/V) para códigos impresos.
const ALPHABET = "ABCDEFGHJKMNPQRSTWXYZ23456789";
export const PUBLIC_CODE_LENGTH = 12;     // ≈58 bits: solo identifica la ficha pública
export const ACTIVATION_CODE_LENGTH = 16; // ≈78 bits: privado, de un solo uso

export function randomCode(length: number) {
  let code = "";
  for (let i = 0; i < length; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export const normalizeCode = (raw: string) => raw.toUpperCase().replace(/[^A-Z0-9]/g, "");

// El código privado nunca se guarda en claro: HMAC-SHA256 con un pepper del servidor.
export function hashActivationCode(code: string) {
  const pepper = process.env.PET_ACTIVATION_PEPPER;
  if (!pepper || pepper.length < 32) throw new Error("PET_ACTIVATION_PEPPER no está configurado.");
  return createHmac("sha256", pepper).update(normalizeCode(code)).digest("hex");
}
