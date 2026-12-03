// B2.3 · Presentación de solicitudes comerciales en SUPERADMIN (puro, sin red ni base de datos).
// Nombres comerciales en vez de SKU, tonos de estado, marca de datos ficticios y enlaces de contacto manual.
// Los enlaces solo abren WhatsApp o el correo del usuario: nunca se envía nada automáticamente.
import { CATALOG } from "../commercial/catalog";
import type { RequestStatus } from "./rules";

export function productLabel(product: string): string {
  return CATALOG.find(e => e.id === product)?.name ?? product;
}

export const STATUS_TONE: Record<RequestStatus, string> = {
  NEW: "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-300",
  IN_REVIEW: "bg-indigo-100 text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-300",
  CONTACTED: "bg-cyan-100 text-cyan-800 dark:bg-cyan-500/15 dark:text-cyan-300",
  QUOTE_SENT: "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  NEGOTIATION: "bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300",
  WON: "bg-green-100 text-green-800 dark:bg-green-500/15 dark:text-green-300",
  LOST: "bg-red-100 text-red-800 dark:bg-red-500/15 dark:text-red-300",
  ARCHIVED: "bg-slate-200 text-slate-700 dark:bg-slate-700/40 dark:text-slate-300",
};

/** Datos del entorno de demostración: dominio reservado .invalid o marcas de QA ficticia. */
export function isFictitious(r: { contactName: string; organization?: string | null; email?: string | null }): boolean {
  return /\.invalid$/i.test(r.email ?? "") || /ficti|QA-(FICTICIO|RET)/i.test(`${r.contactName} ${r.organization ?? ""}`);
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
/** Enlace mailto solo con un correo válido. */
export function mailHref(email: string | null, folio: string): string | null {
  if (!email || !EMAIL.test(email)) return null;
  return `mailto:${email}?subject=${encodeURIComponent(`Tu solicitud ${folio} · SmartNFC`)}`;
}
/** Enlace wa.me solo con un número plausible (8 a 15 dígitos; móviles chilenos de 9 dígitos reciben +56). */
export function whatsappHref(phone: string | null, folio: string): string | null {
  if (!phone) return null;
  let d = phone.replace(/[\s().-]/g, "");
  if (!/^\+?\d{8,15}$/.test(d)) return null;
  d = d.replace(/^\+/, "");
  if (/^9\d{8}$/.test(d)) d = `56${d}`;
  return `https://wa.me/${d}?text=${encodeURIComponent(`Hola, te escribimos de SmartNFC por tu solicitud ${folio}.`)}`;
}
