// SmartNFC Core · E1.7 — ningún texto libre que llegue a una orden, a un archivo público o a la auditoría puede contener un
// código privado de activación (ver ../pet/private-text.ts). El error no repite el texto.
import type { Prisma, PrismaClient } from "@prisma/client";
import { PRIVATE_CODE_TEXT, findPrivateCode } from "../pet/private-text";
import { ProductionError } from "./identity";

/** `texts`: nombre del campo → contenido. Rechaza si alguno contiene un código privado. */
export async function assertNoPrivateCode(db: PrismaClient | Prisma.TransactionClient, texts: Record<string, string | null | undefined>) {
  const field = await findPrivateCode(db, texts);
  if (field) throw new ProductionError(`${field}: ${PRIVATE_CODE_TEXT}`);
}
