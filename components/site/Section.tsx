import type { ReactNode } from "react";
import styles from "./site.module.css";

export type SectionTone = "white" | "soft" | "gradient" | "warm" | "cream";
/** Sección de ancho completo con fondo alternable y contenido limitado al ancho máximo común. */
export function Section({ children, labelledBy, id, tone = "white", tight, className }:
  { children: ReactNode; labelledBy?: string; id?: string; tone?: SectionTone; tight?: boolean; className?: string }) {
  return (
    <section id={id} className={`${styles.section}${className ? ` ${className}` : ""}`} data-tone={tone} data-tight={tight ? "true" : undefined} aria-labelledby={labelledBy}>
      <div className={styles.wrap}>{children}</div>
    </section>
  );
}
/** Rejilla responsive de tarjetas: 1 columna en móvil, 2 en tableta, 3 en escritorio. */
export function CardGrid({ children }: { children: ReactNode }) {
  return <div className={styles.grid} style={{ marginTop: 24 }}>{children}</div>;
}
