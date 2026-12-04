// Logo de las páginas comerciales (C1.2). Usa una versión recortada del logo oficial, sin el margen transparente del PNG
// original, para que el tamaño visible sea idéntico en encabezado y pie de todas las páginas. Siempre en blanco (fondo azul marino).
import Image from "next/image";

const RATIO = 1954 / 444; // proporción del contenido real del logo oficial

export default function SiteLogo({ height, priority = false }: { height: number; priority?: boolean }) {
  return (
    <Image src="/brand/smartnfc-logo-site.png" alt="SmartNFC" width={Math.round(height * RATIO)} height={height}
      style={{ filter: "brightness(0) invert(1)", display: "block", height, width: "auto" }} preload={priority} />
  );
}
