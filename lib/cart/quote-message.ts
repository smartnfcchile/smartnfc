// C1 · Mensaje «Solicitar cotización por WhatsApp» desde el carrito de cotización.
// Se arma en el navegador con el carrito ya calculado por el servidor. Nada se envía ni se guarda: el único destino es
// el enlace de WhatsApp que la persona decide abrir. No es una compra confirmada.
// Reutiliza el número comercial verificado y la limpieza de texto de Locales (F3).
import { PRIVACY_MESSAGE_TAG } from "../../content/legal/privacy";
import { sanitizeField, whatsappRequestUrl } from "../locales/request-message";
import type { PricedCart } from "./rules";

export const CART_QUOTE_REF = "CARRITO-C1";

export function buildCartQuoteMessage(cart: Pick<PricedCart, "lines" | "productsSubtotalText" | "discountText" | "tax">): string {
  const lines: string[] = ["Hola, quiero solicitar una cotización SmartNFC.", ""];
  for (const l of cart.lines) {
    lines.push(`• ${l.quantity} × ${sanitizeField(l.name, 80)} — ${l.unitText} c/u — subtotal ${l.subtotalText}`);
    if (l.personalization?.labels.length) lines.push(`  Personalización: ${l.personalization.labels.join(", ")}`);
    if (l.personalization?.missing.length) lines.push(`  Por elegir: ${l.personalization.missing.join(", ")}`);
    if (l.personalization?.pending.length) lines.push("  Personalización adicional: a coordinar");
  }
  lines.push("");
  if (cart.discountText) lines.push(`Descuentos por volumen: −${cart.discountText}`);
  lines.push(`Subtotal de productos: ${cart.productsSubtotalText} (${cart.tax.note})`);
  lines.push("Despacho: por confirmar");
  lines.push("", "Entiendo que es una cotización y no una compra confirmada.", `Ref: ${CART_QUOTE_REF} · ${PRIVACY_MESSAGE_TAG}`);
  return lines.join("\n");
}

export const cartQuoteUrl = (cart: Parameters<typeof buildCartQuoteMessage>[0]) => whatsappRequestUrl(buildCartQuoteMessage(cart));
