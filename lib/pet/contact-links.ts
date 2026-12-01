// Enlaces de contacto de la ficha pública. Solo se generan para contactos públicos, con consentimiento vigente y
// para el canal autorizado (WhatsApp o llamada). El teléfono debe estar en formato E.164 (+ y 8 a 15 dígitos).
export const E164 = /^\+[1-9][0-9]{7,14}$/;
export function normalizeE164(raw: unknown): string | null {
  const phone = String(raw ?? "").replace(/[\s().-]/g, "");
  return E164.test(phone) ? phone : null;
}

const cleanName = (name: string) => String(name ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || "la mascota";

export function whatsappMessage(petName: string, lost: boolean) {
  const name = cleanName(petName);
  return lost
    ? `Hola, encontré a ${name}, que figura como extraviada en su ficha SmartNFC Pet. ¿Cómo podemos coordinar?`
    : `Hola, vi la ficha SmartNFC Pet de ${name} y quería contactarte.`;
}

export function contactLinks(c: { phone: string | null; whatsapp: boolean; call: boolean }, petName: string, lost: boolean) {
  const phone = normalizeE164(c.phone);
  if (!phone) return { whatsappHref: null, callHref: null };
  return {
    whatsappHref: c.whatsapp ? `https://wa.me/${phone.slice(1)}?text=${encodeURIComponent(whatsappMessage(petName, lost))}` : null,
    callHref: c.call ? `tel:${phone}` : null,
  };
}

// Enlaces reales solo en producción y con habilitación explícita. En el laboratorio la simulación es obligatoria.
export const contactLinksLive = (env: Record<string, string | undefined> = process.env) =>
  env.VERCEL_ENV === "production" && env.PET_CONTACT_LINKS === "1";
