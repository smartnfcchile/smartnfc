import { appendFileSync } from "node:fs";

// Buzón simulado del laboratorio: sustituye a Resend cuando EMAIL_DELIVERY=lab-outbox. Nunca envía correos reales.
// Solo se activa fuera de Vercel (local o pruebas). Opcionalmente escribe en EMAIL_LAB_OUTBOX_FILE (fuera del repo).
export type LabMail = { to: string; subject: string; html: string; at: string };
export const labOutbox: LabMail[] = [];

export const labOutboxEnabled = (env: Record<string, string | undefined> = process.env) =>
  env.EMAIL_DELIVERY === "lab-outbox" && env.VERCEL !== "1" && !env.VERCEL_ENV;

export function deliverToLabOutbox(mail: Omit<LabMail, "at">) {
  const entry = { ...mail, at: new Date().toISOString() };
  labOutbox.push(entry);
  if (labOutbox.length > 200) labOutbox.shift();
  const file = process.env.EMAIL_LAB_OUTBOX_FILE;
  if (file) appendFileSync(file, JSON.stringify(entry) + "\n", { encoding: "utf8", mode: 0o600 });
  return { success: true as const, data: { id: `lab-${labOutbox.length}` } };
}
