import type { PrismaClient } from "@prisma/client";
import { previewLabVerified } from "../pet/preview-lab";

// Buzón simulado del Preview de laboratorio SmartNFC Pet (etapa 9.2). Con EMAIL_DELIVERY=preview-outbox sustituye a
// Resend y NUNCA recurre a él: si falta cualquier condición, el envío se rechaza. Condiciones:
// - VERCEL_ENV=preview y Pet habilitado (nunca producción) con la base Pet verificada en vivo;
// - sin RESEND_API_KEY en el entorno;
// - destinatario ficticio *.test.
// Los mensajes (que pueden contener enlaces con token) solo se guardan en la base Pet, vencen a los 60 minutos y
// solo SUPERADMIN los lee. No se registran en logs ni se devuelven en respuestas públicas.
export const PREVIEW_OUTBOX_TTL_MIN = 60;
const TEST_RECIPIENT = /^[^\s@]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.test$/i;
type Env = Record<string, string | undefined>;
type Db = PrismaClient;
const prismaClient = async () => (await import("../prisma")).prisma;

export const previewOutboxRequested = (env: Env = process.env) => env.EMAIL_DELIVERY === "preview-outbox";

export async function previewOutboxReady(env: Env = process.env, db?: Db): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (env.RESEND_API_KEY) return { ok: false, reason: "RESEND_API_KEY presente" };
  return previewLabVerified(env, db);
}

export async function deliverToPreviewOutbox(mail: { to: string; subject: string; html: string }, env: Env = process.env, db?: Db) {
  const ready = await previewOutboxReady(env, db);
  if (!ready.ok) {
    console.error("[preview-outbox] envío rechazado:", ready.reason); // sin destinatario ni contenido
    return { success: false as const, error: "Buzón simulado no disponible." };
  }
  const to = String(mail.to ?? "").trim().toLowerCase();
  if (!TEST_RECIPIENT.test(to)) {
    console.error("[preview-outbox] envío rechazado: destinatario no ficticio");
    return { success: false as const, error: "Solo se aceptan destinatarios ficticios .test." };
  }
  const client = db ?? (await prismaClient());
  const now = new Date();
  await client.labOutboxMessage.deleteMany({ where: { expiresAt: { lt: now } } });
  const row = await client.labOutboxMessage.create({ data: { recipient: to, subject: String(mail.subject).slice(0, 200), html: mail.html, expiresAt: new Date(+now + PREVIEW_OUTBOX_TTL_MIN * 60_000) } });
  return { success: true as const, data: { id: `preview-${row.id}` } };
}

// Lectura y limpieza: solo para pantallas o acciones que ya validaron SUPERADMIN. Exigen también la compuerta.
async function guardedClient(env: Env, db?: Db) {
  const ready = await previewOutboxReady(env, db);
  if (!ready.ok) throw new Error("Buzón simulado no disponible.");
  return db ?? (await prismaClient());
}
export async function listPreviewOutbox(env: Env = process.env, db?: Db) {
  const client = await guardedClient(env, db);
  return client.labOutboxMessage.findMany({ where: { expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, take: 50 });
}
export async function deletePreviewOutboxMessage(id: string, env: Env = process.env, db?: Db) {
  const client = await guardedClient(env, db);
  return (await client.labOutboxMessage.deleteMany({ where: { id } })).count;
}
export async function purgeExpiredPreviewOutbox(now = new Date(), db?: Db) {
  return ((db ?? (await prismaClient())).labOutboxMessage.deleteMany({ where: { expiresAt: { lt: now } } })).then(r => r.count);
}
