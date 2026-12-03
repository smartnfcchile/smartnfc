"use client";
// Selector del mockup: Tutor / Veterinaria / Pet shop → solicitud por WhatsApp. No guarda datos ni cobra.
import { useState } from "react";
import { wa } from "../../content/mascotas/landing";
import styles from "./mascotas.module.css";

const OPTIONS = [
  { id: "tutor", t: "Tutor", d: "Quiero una chapita para mi mascota.", msg: "Hola, quiero una chapita SmartNFC Pet para mi mascota." },
  { id: "vet", t: "Veterinaria", d: "Quiero ofrecer chapitas a mis clientes.", msg: "Hola, tengo una veterinaria y quiero ofrecer SmartNFC Pet a mis clientes." },
  { id: "shop", t: "Pet shop", d: "Quiero vender SmartNFC Pet en mi tienda.", msg: "Hola, tengo un pet shop y quiero vender SmartNFC Pet." },
] as const;

export default function MascotasAudience() {
  const [sel, setSel] = useState<(typeof OPTIONS)[number]["id"]>("tutor");
  const cur = OPTIONS.find(o => o.id === sel)!;
  return (
    <div className={styles.audience}>
      <div><h2>¿Quieres proteger a tu mascota?</h2><p>Cuéntanos quién eres y te ayudamos con la mejor opción SmartNFC Pet.</p></div>
      <div role="radiogroup" aria-label="¿Quién eres?" className={styles.audOptions}>
        {OPTIONS.map(o => <button key={o.id} type="button" role="radio" aria-checked={sel === o.id} onClick={() => setSel(o.id)}><b>{o.t}</b><span>{o.d}</span></button>)}
      </div>
      <a className={styles.audCta} href={wa(cur.msg)} target="_blank" rel="noopener noreferrer">Quiero una propuesta →</a>
    </div>
  );
}
