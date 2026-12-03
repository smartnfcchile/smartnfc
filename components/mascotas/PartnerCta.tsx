"use client";
// Solicitud para distribuidores: el mensaje de WhatsApp se adapta al tipo de negocio. No guarda datos ni cobra.
import { useState } from "react";
import { Store, Stethoscope, Building, Handshake } from "lucide-react";
import { wa } from "../../content/mascotas/landing";
import CommercialRequestPanel from "../commercial/CommercialRequestPanel";
import styles from "./mascotas.module.css";

const TYPES = [
  { id: "vet", t: "Veterinaria", icon: Stethoscope, msg: "Hola, tengo una veterinaria y quiero ser distribuidor de SmartNFC Pet para ofrecer chapitas inteligentes a mis clientes." },
  { id: "shop", t: "Pet shop", icon: Store, msg: "Hola, tengo un pet shop y quiero ser distribuidor de SmartNFC Pet." },
  { id: "other", t: "Otro negocio", icon: Building, msg: "Hola, tengo un negocio relacionado con mascotas y quiero ser distribuidor de SmartNFC Pet." },
] as const;

export default function PartnerCta() {
  const [sel, setSel] = useState<(typeof TYPES)[number]["id"]>("vet");
  const cur = TYPES.find(t => t.id === sel)!;
  return (
    <div className={styles.partnerCta}>
      <div role="radiogroup" aria-label="Tipo de negocio" className={styles.partnerTypes}>
        {TYPES.map(({ id, t, icon: I }) => <button key={id} type="button" role="radio" aria-checked={sel === id} onClick={() => setSel(id)}><I size={18} aria-hidden="true" />{t}</button>)}
      </div>
      <a className={styles.partnerBtn} href={wa(cur.msg)} target="_blank" rel="noopener noreferrer"><Handshake size={18} aria-hidden="true" />Quiero ser distribuidor</a>
      <CommercialRequestPanel key={sel} whatsappMessage={cur.msg} requireOrganization organizationLabel="Nombre del negocio"
        draft={{ line: "MASCOTAS", type: "WHOLESALE", product: "PET_PARTNER", answers: { negocio: cur.t }, origin: "/mascotas" }} />
    </div>
  );
}
