// Textos de la landing Mascotas. Sin montos (vienen del catálogo, tarifario:2026-12-02), sin testimonios ni cifras, sin funciones no habilitadas
// (sin geolocalización, ficha veterinaria ni pagos). Datos de demostración: ficticios.
import { SALES_WHATSAPP_DIGITS } from "../locales/contact";

export const wa = (msg: string) => `https://wa.me/${SALES_WHATSAPP_DIGITS}?text=${encodeURIComponent(msg)}`;
export const WA_BUY = wa("Hola, quiero adquirir una chapita SmartNFC Pet para mi mascota. ¿Me ayudan con la compra?");
export const WA_PARTNER = wa("Hola, tengo una veterinaria o pet shop y quiero conocer el programa SmartNFC Pet.");
export const WA_DOUBT = wa("Hola, tengo una consulta sobre SmartNFC Pet.");

export const MASCOTAS_STEPS = [
  { t: "Activa", d: "Registra la chapita y completa la ficha de tu mascota en pocos minutos.", asset: "paso1" },
  { t: "Protege", d: "Tu mascota lleva su chapita y tú decides qué información se muestra.", asset: "paso2" },
  { t: "Reencuentra", d: "Quien la encuentra acerca su celular o escanea el QR y te contacta.", asset: "paso3" },
] as const;

export const MASCOTAS_BENEFITS = [
  { t: "Sin instalar aplicaciones", d: "Quien encuentra a tu mascota solo necesita su celular.", icon: "smartphone" },
  { t: "Contacto directo con el tutor", d: "WhatsApp o llamada, según lo que tú decidas mostrar.", icon: "phone" },
  { t: "Información editable", d: "Actualiza la ficha de tu mascota cuando quieras.", icon: "pencil" },
  { t: "Modo extravío", d: "Activa el aviso para que quien la encuentre sepa que la están buscando.", icon: "bell" },
  { t: "Tecnología NFC y QR", d: "Funciona acercando el celular o escaneando el código.", icon: "nfc" },
  { t: "Control de privacidad", d: "Tú eliges qué contactos y datos se muestran.", icon: "lock" },
] as const;


/** Lo que incluye la compra de la chapita (tarifario:2026-12-02). Sin promesas de servicio perpetuo. */
export const MASCOTAS_INCLUDED = ["Perfil digital incluido", "Alerta de extravío incluida", "Sin mensualidad obligatoria"] as const;

export const MASCOTAS_PARTNER_POINTS = [
  "Distribuye chapitas inteligentes en tu veterinaria o pet shop.",
  "Ofrece a tus clientes una solución simple de identificación para sus mascotas.",
  "Condiciones mayoristas cotizadas individualmente.",
] as const;
