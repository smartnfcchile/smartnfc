"use client";
// Demostración interactiva en dos columnas: explicación y selector de modo a la izquierda, simulador de celular a la
// derecha (altura fija con desplazamiento interno, estable al cambiar de modo). Datos 100 % ficticios (los mismos de
// /demo/pet). No envía mensajes, no llama ni lee la base de datos: reutiliza la ficha pública real solo para mostrarla.
import { useState, type ReactNode } from "react";
import { BellRing, IdCard } from "lucide-react";
import PetPublicCard from "../pet/PetPublicCard";
import { simon } from "../../app/demo/pet/data";
import styles from "./mascotas.module.css";

export default function MascotasDemo({ children }: { children: ReactNode }) {
  const [lost, setLost] = useState(false);
  const [notice, setNotice] = useState("");
  return (
    <div className={styles.demo}>
      <div className={styles.demoText}>
        {children}
        <div role="group" aria-label="Estado de la ficha" className={styles.toggle}>
          {([false, true] as const).map(v => (
            <button key={String(v)} type="button" aria-pressed={lost === v} data-lost={v}
              onClick={() => { setLost(v); setNotice(""); }}>
              {v ? <BellRing size={18} aria-hidden="true" /> : <IdCard size={18} aria-hidden="true" />}{v ? "Modo extravío" : "Ficha normal"}
            </button>
          ))}
        </div>
        <p className={styles.demoNote}>Demostración con datos ficticios: los botones de contacto no llaman ni envían mensajes.</p>
      </div>
      <div className={styles.phoneFrame}>
        <div className={styles.phone} tabIndex={0} aria-label="Simulador de la ficha pública (desplazable)">
          <PetPublicCard as="div" phoneLabel="Teléfono de demostración" notice={notice} sizes="390px"
            footerNote="Ficha de demostración con datos ficticios." photoCredit={simon.photoCredit}
            onContact={k => setNotice(`Simulación: ${k === "call" ? "llamada" : "mensaje por WhatsApp"}. No se envió nada.`)}
            pet={{ name: simon.name, species: simon.species, breed: simon.breed, age: simon.age, photo: simon.photo, photoAlt: simon.photoAlt,
              traits: simon.traits, approach: simon.approach, lost, lostSince: simon.lost.since, lostPlace: simon.lost.place,
              contacts: [{ id: "demo", name: simon.contact.name, relation: simon.contact.relation, phone: simon.contact.phone, whatsapp: true, call: true }] }} />
        </div>
      </div>
    </div>
  );
}
