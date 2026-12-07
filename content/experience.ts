// SmartNFC Experience (E1, diseño visual). Las cuatro experiencias que se prueban acercando el celular.
// `href: null` = enlace pendiente de E2 (se mostrará como "Pendiente" y no navega). No inventar rutas.
import { SALES_WHATSAPP_DIGITS } from "./locales/contact";

export type ExperienceItem = {
  id: "perfil" | "local" | "uv" | "pet";
  tag: string;
  title: string;
  text: string;
  cta: string;
  href: string | null;
  pendingNote?: string;
  image: { src: string; alt: string };
};

export const EXPERIENCE_ITEMS: readonly ExperienceItem[] = [
  { id: "perfil", tag: "Perfil profesional", title: "Ariel Jara",
    text: "Una tarjeta NFC que abre un perfil digital: contacto, redes y guardar contacto en un toque.",
    cta: "Ver perfil", href: "/c/ariel-jara",
    image: { src: "/images/personas/persona-profesional.webp", alt: "Profesional acercando su tarjeta NFC a un celular" } },
  { id: "local", tag: "SmartNFC Local", title: "Sakura Sushi",
    text: "Un punto inteligente en la mesa: carta, reseñas y promociones del local desde el celular.",
    cta: "Probar experiencia", href: null, pendingNote: "Pendiente E2 · motor Locales",
    image: { src: "/images/locales/escena-sakura-mesas.webp", alt: "Comedor de un restaurante de sushi con soporte SmartNFC en la mesa" } },
  { id: "uv", tag: "Campaña", title: "Índice UV SmartNFC",
    text: "Una campaña que entrega el índice UV de tu zona y recomendaciones de protección al instante.",
    cta: "Ver índice UV", href: null, pendingNote: "Pendiente E2 · ruta por definir",
    image: { src: "/images/soluciones-nfc/soluciones-uv.webp", alt: "Consulta del índice UV desde un celular" } },
  { id: "pet", tag: "SmartNFC Pet", title: "Hipólito",
    text: "Una chapita NFC y QR que abre la ficha de la mascota para avisar a su tutor si se pierde.",
    cta: "Conocer a Hipólito", href: null, pendingNote: "Pendiente E2 · motor Pet",
    image: { src: "/images/mascotas/hipolito.webp", alt: "Hipólito, un gato con su chapita SmartNFC" } },
];

export const EXPERIENCE_WHATSAPP = `https://wa.me/${SALES_WHATSAPP_DIGITS}?text=${encodeURIComponent(
  "Hola, probé SmartNFC Experience y quiero cotizar una solución.")}`;

export const EXPERIENCE_SHARE_URL = "https://www.smartnfc.cl/experiencia";

export const EXPERIENCE_SHARE = {
  title: "SmartNFC Experience",
  text: "Una sola tecnología. Cuatro experiencias reales. Infinitas posibilidades.",
};
