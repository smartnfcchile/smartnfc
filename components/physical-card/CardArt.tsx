// C2b · Tarjeta dibujada con el dibujador común (lib/physical-card/render.ts): la vista previa es el MISMO SVG que se
// exporta (solo cambia el encuadre: área de corte en pantalla, lienzo con sangrado en el archivo).
// El SVG se arma con textos escapados y solo admite imágenes locales o en memoria del navegador.
"use client";
import { useId, useMemo } from "react";
import { renderCardSvg } from "../../lib/physical-card/render";
import type { CardSideDesign } from "../../lib/physical-card/templates";

export default function CardArt({ side, qrValue, sample = false, guides = false, label, title, className, remoteImages = false, view = "trim" }: {
  side: CardSideDesign; qrValue: string; sample?: boolean; guides?: boolean; label?: string; title?: string; className?: string; remoteImages?: boolean;
  /** «bleed»: muestra el sangrado (diseño propio, con guías de corte, seguridad y zonas reservadas). */
  view?: "trim" | "bleed";
}) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const svg = useMemo(() => renderCardSvg(side, { qrValue, sample, guides, view, title, idPrefix: `k${id}`, remoteImages }), [side, qrValue, sample, guides, title, id, remoteImages, view]);
  return (
    <figure className={className} style={{ margin: 0 }}>
      {label && <figcaption style={{ textAlign: "center", fontSize: 10, fontWeight: 700, letterSpacing: ".2em", textTransform: "uppercase", color: "#64748b", marginBottom: 8 }}>{label}</figcaption>}
      <div style={{ aspectRatio: view === "bleed" ? "91.6 / 59.98" : "85.6 / 53.98", width: "100%", borderRadius: view === "bleed" ? "2px" : "4.5% / 7%", overflow: "hidden", boxShadow: "0 18px 40px #08183a2e", lineHeight: 0 }}
        dangerouslySetInnerHTML={{ __html: svg.replace("<svg ", '<svg width="100%" height="100%" ') }} />
    </figure>
  );
}
