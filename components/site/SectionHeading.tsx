import type { ReactNode } from "react";
import styles from "./site.module.css";

type Props = { eyebrow?: string; title: ReactNode; lead?: ReactNode; id?: string; align?: "left" | "center" };

export default function SectionHeading({ eyebrow, title, lead, id, align = "left" }: Props) {
  return (
    <div className={`${styles.heading} ${align === "center" ? styles.headingCenter : ""}`}>
      {eyebrow ? <p className={styles.eyebrow}>{eyebrow}</p> : null}
      <h2 id={id} className={styles.headingTitle}>{title}</h2>
      {lead ? <p className={styles.headingLead}>{lead}</p> : null}
    </div>
  );
}
