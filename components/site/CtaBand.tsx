// Banda de cierre: fotografía panorámica con degradado y llamadas a la acción superpuestas.
import Image from "next/image";
import type { ReactNode } from "react";
import styles from "./site.module.css";

type Props = { title: ReactNode; text?: string; id?: string; children: ReactNode;
  image?: { file: string; alt: string }; tone?: "dark" | "warm" };

export default function CtaBand({ title, text, id, children, image, tone = "dark" }: Props) {
  return (
    <section className={styles.band} data-tone={tone} aria-labelledby={id}>
      {image ? <Image src={image.file} alt={image.alt} fill sizes="100vw" loading="lazy" className={styles.bandImg} /> : null}
      <div className={`${styles.wrap} ${styles.bandInner}`}>
        <div>
          <h2 id={id} className={styles.bandTitle}>{title}</h2>
          {text ? <p className={styles.bandText}>{text}</p> : null}
        </div>
        <div className={styles.bandActions}>{children}</div>
      </div>
    </section>
  );
}
