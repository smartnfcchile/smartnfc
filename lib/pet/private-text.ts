// SmartNFC · E1.7 — detecta códigos privados de activación en texto libre, antes de guardarlo en órdenes, archivos públicos o
// auditoría. Dos barreras:
//  1. Forma: 16 símbolos del alfabeto, seguidos o agrupados de a 4 (con o sin números), aunque el código no exista.
//  2. Coincidencia exacta: cada tramo de 16 símbolos del texto, sin importar cómo esté separado, se compara por su HMAC con los
//     códigos vigentes. Detecta cualquier código real, también de otro lote o compuesto solo por letras.
// Nunca descifra ni devuelve códigos: solo el nombre del campo.
import type { Prisma, PrismaClient } from "@prisma/client";
import { mentionsPrivateCode } from "../production/order-rules";
import { ACTIVATION_CODE_LENGTH, hashActivationCode, normalizeCode } from "./codes";

const CODE_RE = /^[ABCDEFGHJKMNPQRSTWXYZ2-9]+$/;
export const PRIVATE_CODE_TEXT = "parece contener un código privado de activación. Aquí solo van datos públicos: quítalo.";

/** `texts`: nombre del campo → contenido. Devuelve el primer campo que contiene un código privado, o null. */
export async function findPrivateCode(db: PrismaClient | Prisma.TransactionClient, texts: Record<string, string | null | undefined>) {
  const fieldByHash = new Map<string, string>();
  for (const [field, text] of Object.entries(texts)) {
    if (!text) continue;
    if (mentionsPrivateCode(text)) return field;
    const plain = normalizeCode(text);
    for (let i = 0; i + ACTIVATION_CODE_LENGTH <= plain.length; i++) {
      const piece = plain.slice(i, i + ACTIVATION_CODE_LENGTH);
      if (CODE_RE.test(piece)) fieldByHash.set(hashActivationCode(piece), field);
    }
  }
  if (!fieldByHash.size) return null;
  const hit = await db.petTag.findFirst({ where: { activationCodeHash: { in: [...fieldByHash.keys()] } }, select: { activationCodeHash: true } });
  return hit ? fieldByHash.get(hit.activationCodeHash!)! : null;
}
