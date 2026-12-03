// Imágenes de la landing Mascotas. `ready:false` = archivo definitivo aún no entregado (ChatGPT): se muestra un espacio
// reservado. Al copiar el archivo a /public/images/mascotas/, basta cambiar `ready` a true.
export type MascotasAsset = { id: string; file: string; width: number; height: number; alt: string; ready: boolean; note: string };
const dir = "/images/mascotas/";
export const MASCOTAS_ASSETS = {
  hero: { id: "hero", file: `${dir}mascotas-hero.webp`, width: 1600, height: 900, alt: "Un perro y un gato con su chapita SmartNFC", ready: true, note: "Encabezado emocional con perro y gato" },
  chapita: { id: "chapita", file: `${dir}mascotas-chapita.webp`, width: 1200, height: 900, alt: "Chapitas inteligentes SmartNFC Pet", ready: true, note: "Producto: chapita (frente y reverso)" },
  paso1: { id: "paso1", file: `${dir}mascotas-paso-activa.webp`, width: 800, height: 600, alt: "Activar la chapita desde el teléfono", ready: true, note: "Paso 1 · Activa" },
  paso2: { id: "paso2", file: `${dir}mascotas-paso-protege.webp`, width: 800, height: 600, alt: "Mascota con su chapita puesta", ready: true, note: "Paso 2 · Protege" },
  paso3: { id: "paso3", file: `${dir}mascotas-paso-reencuentra.webp`, width: 800, height: 600, alt: "Una persona escanea la chapita de una mascota", ready: true, note: "Paso 3 · Reencuentra" },
  hipolito: { id: "hipolito", file: `${dir}hipolito.webp`, width: 1200, height: 1500, alt: "Hipólito, un gato blanco y naranjo, descansando abrazado a su peluche", ready: true, note: "Foto real de Hipólito (autorizada)" },
  partners: { id: "partners", file: `${dir}mascotas-veterinaria.webp`, width: 1600, height: 900, alt: "Veterinaria o pet shop con el soporte de chapitas SmartNFC", ready: true, note: "Veterinarias y pet shops" },
  cierre: { id: "cierre", file: `${dir}mascotas-cierre.webp`, width: 1600, height: 900, alt: "Una familia reencontrándose con su mascota", ready: true, note: "Cierre emocional" },
  og: { id: "og", file: `${dir}mascotas-og.jpg`, width: 1200, height: 630, alt: "SmartNFC Mascotas: su camino de vuelta a casa", ready: true, note: "Imagen para compartir (Open Graph). NO usar hasta reemplazar el logo recreado por el oficial" },
} as const satisfies Record<string, MascotasAsset>;
export type MascotasAssetId = keyof typeof MASCOTAS_ASSETS;
