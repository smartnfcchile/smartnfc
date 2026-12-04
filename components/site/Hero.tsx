// Hero fotográfico de extremo a extremo: la fotografía ocupa todo el ancho y el texto se superpone sobre un degradado
// (azul marino por defecto; `tone="warm"` usa crema para Mascotas). Sin tarjeta de imagen independiente.
import Image from "next/image";
import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import styles from "./site.module.css";

type Props = {
  id: string; eyebrow?: string; title: ReactNode; lead: string; actions: ReactNode;
  badges?: readonly { icon: LucideIcon; label: string }[];
  image: { file: string; width: number; height: number; alt: string };
  tone?: "dark" | "warm";
  extra?: ReactNode;
  /** Leyenda sobre la fotografía, p. ej. «Imagen ilustrativa». */
  imageNote?: string;
};

export default function Hero({ id, eyebrow, title, lead, actions, badges, image, tone = "dark", extra, imageNote }: Props) {
  return (
    <section className={styles.hero} data-tone={tone} aria-labelledby={id}>
      <Image src={image.file} alt={image.alt} fill preload sizes="100vw" className={styles.heroImg} />
      {imageNote ? <span className={styles.imageNote}>{imageNote}</span> : null}
      <div className={`${styles.wrap} ${styles.heroInner}`}>
        <div className={styles.heroText}>
          {eyebrow ? <p className={styles.heroEyebrow}>{eyebrow}</p> : null}
          <h1 id={id} className={styles.heroTitle}>{title}</h1>
          <p className={styles.heroLead}>{lead}</p>
          <div className={styles.heroActions}>{actions}</div>
          {extra ? <div className={styles.heroExtra}>{extra}</div> : null}
          {badges ? <ul className={styles.heroBadges}>{badges.map(({ icon: I, label }) => <li key={label}><I aria-hidden="true" size={22} strokeWidth={1.8} />{label}</li>)}</ul> : null}
        </div>
      </div>
    </section>
  );
}
