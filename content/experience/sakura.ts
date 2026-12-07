// Sakura Sushi Bar: marca FICTICIA de demostración para SmartNFC Experience. Sin base de datos ni pedidos reales.
import { BRAND_DEFAULT_SECONDARY, brandInitials, readableTextColor, type ResolvedLocalBrand } from "../../lib/local/brand";
import type { PromotionView } from "../../lib/local/objective-config";

const PRIMARY = "#be185d";
const LOGO = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#08183a"/><g fill="#f7b6c8" transform="translate(32 30)">' + [0, 72, 144, 216, 288].map(r => `<ellipse rx="7" ry="12" cy="-11" transform="rotate(${r})"/>`).join("") + '</g><circle cx="32" cy="30" r="5" fill="#19d3e8"/><text x="32" y="58" font-family="sans-serif" font-size="8" font-weight="700" fill="#fff" text-anchor="middle">SAKURA</text></svg>');

export const SAKURA_BRAND: ResolvedLocalBrand = {
  displayName: "Sakura Sushi Bar",
  shortDescription: "Cocina nikkei y sushi de autor junto al lago · demostración",
  logoUrl: LOGO, coverImageUrl: "/images/locales/escena-sakura-mesas.webp",
  primaryColor: PRIMARY, secondaryColor: BRAND_DEFAULT_SECONDARY, onPrimary: readableTextColor(PRIMARY),
  address: "Av. Costanera 1234, Puerto Varas (ficticio)", phone: null, websiteUrl: null, mapsUrl: null,
  initials: brandInitials("Sakura Sushi Bar"),
  sources: { displayName: "location", logoUrl: "location", coverImageUrl: "location", primaryColor: "location", secondaryColor: "default", address: "location" },
};

export const SAKURA_PROMOTION: PromotionView = {
  title: "Happy Hour Sakura",
  description: "De lunes a jueves, 18:00 a 20:00: 2×1 en rolls clásicos y 20% en tablas para compartir.",
  imageUrl: null, status: "active", periodText: "Promoción ficticia de demostración",
};

export type MenuItem = { name: string; desc: string; price: number; tags?: string[] };
export type MenuCategory = { id: string; name: string; items: MenuItem[] };

export const SAKURA_MENU: MenuCategory[] = [
  { id: "entradas", name: "Entradas", items: [
    { name: "Gyozas de cerdo", desc: "Cinco unidades, salsa ponzu y cebollín.", price: 6900 },
    { name: "Edamame", desc: "Con sal de mar y limón.", price: 4500, tags: ["Vegano"] },
    { name: "Ceviche nikkei", desc: "Pesca del día, leche de tigre de ají amarillo y camote.", price: 9900, tags: ["Recomendado"] },
  ] },
  { id: "rolls", name: "Rolls", items: [
    { name: "Sakura roll", desc: "Salmón, palta y queso crema, envuelto en salmón flameado.", price: 9500, tags: ["Recomendado"] },
    { name: "Acevichado", desc: "Camarón tempura, palta y salsa acevichada.", price: 9200 },
    { name: "Veggie roll", desc: "Palta, pepino, espárrago y mango.", price: 7500, tags: ["Vegano"] },
  ] },
  { id: "tablas", name: "Tablas", items: [
    { name: "Tabla Sakura 30 piezas", desc: "Selección del chef para compartir entre 2 o 3 personas.", price: 26900 },
    { name: "Tabla nikkei 20 piezas", desc: "Rolls acevichados, tiraditos y nigiris.", price: 19900 },
  ] },
  { id: "bebidas", name: "Bebidas", items: [
    { name: "Limonada de jengibre", desc: "Natural, con menta.", price: 3900 },
    { name: "Té verde frío", desc: "Matcha y limón.", price: 3500 },
  ] },
];

export const clp = (n: number) => "$" + n.toLocaleString("es-CL");
