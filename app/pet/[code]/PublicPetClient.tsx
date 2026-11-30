"use client";

import { useEffect, useRef, useState } from "react";
import PetPublicCard, { type PublicPetView } from "../../../components/pet/PetPublicCard";

// Ficha pública real. En el laboratorio WhatsApp y llamada se simulan: no se abre wa.me ni tel:.
export default function PublicPetClient({ code, source, pet }: { code: string; source: string | null; pet: PublicPetView }) {
  const [notice, setNotice] = useState("");
  const sent = useRef(false);

  useEffect(() => {
    // Quita la marca de origen de la URL para que una recarga o un enlace compartido no la reutilice.
    if (source) history.replaceState(null, "", location.pathname);
    // Solo cuenta una lectura cuando la ficha se muestra realmente (no en precarga ni pestaña oculta).
    const doc = document as Document & { prerendering?: boolean };
    const send = () => {
      if (sent.current || doc.prerendering || document.visibilityState !== "visible") return;
      sent.current = true;
      fetch("/api/pet/scan", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, s: source }) }).catch(() => {});
    };
    send();
    document.addEventListener("visibilitychange", send);
    document.addEventListener("prerenderingchange", send);
    return () => { document.removeEventListener("visibilitychange", send); document.removeEventListener("prerenderingchange", send); };
  }, [code, source]);

  return <div className="min-h-screen bg-[#f6f3ee] text-[#1c1917]">
    <PetPublicCard preload pet={pet} notice={notice} footerNote="Ficha publicada por su tutor mediante SmartNFC Pet."
      onContact={(kind, c) => setNotice(`Simulación de laboratorio: ${kind === "call" ? `llamada a ${c.name}` : `${pet.lost ? "aviso" : "mensaje"} por WhatsApp a ${c.name}`}. No se envió ningún mensaje ni se realizó ninguna llamada.`)} />
  </div>;
}
