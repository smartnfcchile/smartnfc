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

// «Encontré a esta mascota»: la ubicación es voluntaria y solo viaja dentro del mensaje de WhatsApp que abre quien
// encontró a la mascota. Nunca se envía a servidores SmartNFC.
export function mapsLink(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return `https://www.google.com/maps?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export function foundMessage(petName: string, lost: boolean, maps: string | null) {
  const name = cleanName(petName);
  const intro = lost ? `Hola, encontré a ${name}, que figura como extraviada en su ficha SmartNFC Pet.` : `Hola, encontré a ${name} gracias a su ficha SmartNFC Pet.`;
  return maps ? `${intro} Estoy aquí: ${maps} ¿Cómo podemos coordinar?` : `${intro} ¿Cómo podemos coordinar?`;
}

// Reescribe solo el texto de un enlace wa.me ya autorizado (mismo número); cualquier otro enlace se descarta.
export function withWhatsappText(href: string | null | undefined, text: string): string | null {
  const m = /^https:\/\/wa\.me\/([1-9][0-9]{7,14})\?text=/.exec(String(href ?? ""));
  return m ? `https://wa.me/${m[1]}?text=${encodeURIComponent(text)}` : null;
}
