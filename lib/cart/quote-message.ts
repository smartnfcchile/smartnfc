// C1 · Mensaje «Solicitar cotización por WhatsApp» desde el carrito de cotización.
// Se arma en el navegador con el carrito ya calculado por el servidor. Nada se envía ni se guarda: el único destino es
// el enlace de WhatsApp que la persona decide abrir. No es una compra confirmada.
// Reutiliza el número comercial verificado y la limpieza de texto de Locales (F3).
import { PRIVACY_MESSAGE_TAG } from "../../content/legal/privacy";
import { sanitizeField, whatsappRequestUrl } from "../locales/request-message";
import type { PricedCart } from "./rules";
import { STUDIO_TEXT_FIELDS, studioImagesSummary, studioStyleSummary, type StudioDesign } from "../physical-card/public-design";

export const CART_QUOTE_REF = "CARRITO-C1";

/** C2a · Textos de Studio por línea (`key`; carritos anteriores: id del producto). Solo lo que el visitante escribió para imprimir. */
export type CartDesigns = Partial<Record<string, StudioDesign>>;
/** C2b.2 · Las imágenes no viajan en el mensaje: quedan en el navegador del cliente. */
export const STUDIO_FILES_NOTE = "Los archivos quedan en mi navegador; los envío cuando me los pidan.";
export const STUDIO_QUOTE_NOTE = "Diseño hecho en SmartNFC Studio: vista previa referencial, no es el arte final. Lo revisamos y confirmamos contigo.";

export function buildCartQuoteMessage(cart: Pick<PricedCart, "lines" | "productsSubtotalText" | "discountText" | "tax">, designs: CartDesigns = {}): string {
  const lines: string[] = ["Hola, quiero solicitar una cotización SmartNFC.", ""];
  for (const l of cart.lines) {
    lines.push(`• ${l.quantity} × ${sanitizeField(l.name, 80)} — ${l.unitText} c/u — subtotal ${l.subtotalText}`);
    if (l.personalization?.labels.length) lines.push(`  Personalización: ${l.personalization.labels.join(", ")}`);
    if (l.personalization?.missing.length) lines.push(`  Por elegir: ${l.personalization.missing.join(", ")}`);
    const d = designs[l.key] ?? designs[l.id];
    if (d) {
      const texts = STUDIO_TEXT_FIELDS.filter(f => d[f.key]).map(f => `${f.label}: ${sanitizeField(d[f.key], f.max)}`);
      if (texts.length) lines.push(`  Textos de la tarjeta: ${texts.join(" · ")}`);
      const look = studioStyleSummary(d);
      if (look) lines.push(`  Estilo: ${look}`);
      const pics = studioImagesSummary(d, l.personalization?.options.plantilla);
      if (pics) lines.push(`  Imágenes: ${pics}. ${STUDIO_FILES_NOTE}`);
      lines.push(`  ${STUDIO_QUOTE_NOTE}`);
    }
    if (l.pack) lines.push(`  ${l.pack}`);
    if (l.notice) lines.push(`  ${l.notice}`);
    if (l.personalization?.pending.length) lines.push("  Personalización adicional: a coordinar");
  }
  lines.push("");
  if (cart.discountText) lines.push(`Descuentos por volumen: −${cart.discountText}`);
  lines.push(`Subtotal de productos: ${cart.productsSubtotalText} (${cart.tax.note})`);
  lines.push("Despacho: por confirmar");
  lines.push("", "Entiendo que es una cotización y no una compra confirmada.", `Ref: ${CART_QUOTE_REF} · ${PRIVACY_MESSAGE_TAG}`);
  return lines.join("\n");
}

export const cartQuoteUrl = (cart: Parameters<typeof buildCartQuoteMessage>[0], designs?: CartDesigns) => whatsappRequestUrl(buildCartQuoteMessage(cart, designs));
