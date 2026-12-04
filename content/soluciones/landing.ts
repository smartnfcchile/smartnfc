// Textos de la landing Soluciones NFC. Sin precios ni cifras, sin casos de éxito ni asistencia de emergencia.
// Las escenas son ilustrativas. `status` distingue lo disponible de las propuestas a medida.
import { SALES_WHATSAPP_DIGITS } from "../locales/contact";
export const waSol = (msg: string) => `https://wa.me/${SALES_WHATSAPP_DIGITS}?text=${encodeURIComponent(msg)}`;
export const WA_DEMO = waSol("Hola, quiero solicitar una demostración de Soluciones NFC de SmartNFC.");

export const SOLUCIONES_CARDS = [
  { id: "uv", title: "Radiación UV", asset: "uv", status: "available", cta: "Cotizar solución UV", text: "Información de prevención y cuidado de la salud en faena, accesible desde el punto NFC." },
  { id: "extintores", title: "Extintores", asset: "extintores", status: "proposal", cta: "Cotizar gestión de extintores", text: "Identificación individual de cada extintor y su próxima mantención, con un toque." },
  { id: "turismo", title: "Turismo Inteligente", asset: "turismo", status: "proposal", cta: "Cotizar proyecto turístico", text: "Destinos conectados con información útil y actualizable para visitantes." },
  { id: "seguridad", title: "Seguridad Ciudadana", asset: "seguridad", status: "proposal", cta: "Cotizar proyecto municipal", text: "Puntos con información para la comunidad en espacios públicos. No reemplaza los servicios de emergencia." },
] as const;
export const STATUS_LABEL = { available: "Disponible", proposal: "Propuesta a medida" } as const;

export const SOLUCIONES_STEPS = [
  { t: "Definimos la solución", d: "Conversamos tu necesidad y diseñamos el punto, el contenido y la señalética." },
  { t: "Instalamos los puntos NFC", d: "Cada punto lleva NFC y QR y se vincula a su información antes de la entrega." },
  { t: "Se accede con un toque", d: "La persona acerca su celular o escanea el QR y ve la información, sin instalar aplicaciones." },
] as const;

export const SOLUCIONES_BENEFITS = [
  { t: "Simple y rápido", d: "Funciona con celulares con NFC o escaneando el QR." },
  { t: "Flexible", d: "Se adapta a tu operación y a tus necesidades." },
  { t: "Escalable", d: "Crece junto a tu organización, punto a punto." },
  { t: "Información al día", d: "Actualizas el contenido sin cambiar el punto físico." },
] as const;

export const SOLUCIONES_SECTORS = [
  { t: "Industrias", d: "Seguridad, trazabilidad e información en planta." },
  { t: "Prevención de riesgos", d: "Información y capacitación en terreno." },
  { t: "Municipalidades", d: "Espacios públicos conectados." },
  { t: "Turismo", d: "Experiencias y destinos con información útil." },
  { t: "Acuicultura", d: "Prevención UV y gestión de activos en faena." },
] as const;
