// Tarjeta comercial reutilizable (línea de negocio, solución, producto). Bordes redondeados, imagen opcional.
// Sin `cta`, o con `unavailable`, no genera enlace: muestra "Próximamente".
import Image from "next/image";
import type { ReactNode } from "react";
import CtaButton, { type CtaVariant } from "./CtaButton";
import styles from "./site.module.css";

type Props = {
  kicker?: string;
  title: string;
  children?: ReactNode;
  image?: { src: string; width: number; height: number; alt?: string; illustrative?: boolean };
  cta?: { label: string; href: string; variant?: CtaVariant };
  unavailable?: boolean;
  icon?: ReactNode;
};

export default function CommercialCard({ kicker, title, children, image, cta, unavailable, icon }: Props) {
  return (
    <article className={styles.card}>
      {image ? (
        <div className={styles.cardMedia}>
          <Image src={image.src} alt={image.alt ?? ""} width={image.width} height={image.height}
            sizes="(max-width: 719px) 100vw, (max-width: 1119px) 50vw, 360px" className={styles.cardImg} loading="lazy" />
          {image.illustrative ? <span className={styles.cardTag}>Imagen ilustrativa</span> : null}
        </div>
      ) : null}
      <div className={styles.cardBody}>
        {icon ? <span className={styles.cardIcon} aria-hidden="true">{icon}</span> : null}
        {kicker ? <p className={styles.eyebrow}>{kicker}</p> : null}
        <h3 className={styles.cardTitle}>{title}</h3>
        {children ? <div className={styles.cardText}>{children}</div> : null}
        {cta && !unavailable ? <CtaButton href={cta.href} variant={cta.variant ?? "primary"}>{cta.label}</CtaButton>
          : unavailable ? <span className={styles.soon}>Próximamente</span> : null}
      </div>
    </article>
  );
}
