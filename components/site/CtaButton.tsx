// Botón/enlace de llamada a la acción compartido. Enlaces externos (WhatsApp) se abren en pestaña nueva.
import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./site.module.css";

export type CtaVariant = "primary" | "accent" | "ghost";
type Props = { href: string; variant?: CtaVariant; external?: boolean; ariaLabel?: string; className?: string; children: ReactNode };

export default function CtaButton({ href, variant = "primary", external, ariaLabel, className, children }: Props) {
  const cls = `${styles.cta} ${styles[`cta_${variant}`]}${className ? ` ${className}` : ""}`;
  return external || /^https?:/.test(href)
    ? <a href={href} className={cls} aria-label={ariaLabel} target="_blank" rel="noopener noreferrer">{children}</a>
    : <Link href={href} className={cls} aria-label={ariaLabel}>{children}</Link>;
}
