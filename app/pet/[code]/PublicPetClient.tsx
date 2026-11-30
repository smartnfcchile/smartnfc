"use client";

import { useEffect, useRef, useState } from "react";
import PetPublicCard, { type PublicPetView } from "../../../components/pet/PetPublicCard";

// Ficha pública real. Con simulate (obligatorio fuera de producción) WhatsApp y llamada no abren wa.me ni tel::
// se muestra el enlace exacto que se usaría, sin enviar mensajes ni llamar.
export default function PublicPetClient({ code, source, pet, simulate }: { code: string; source: string | null; pet: PublicPetView; simulate: boolean }) {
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
      onContact={simulate ? (kind, c) => setNotice(`Simulación de laboratorio: ${kind === "call" ? `se abriría ${c.callHref ?? "la llamada"}` : `se abriría WhatsApp (${c.whatsappHref ?? "sin enlace"})`}. No se envió ningún mensaje ni se realizó ninguna llamada.`) : undefined} />
  </div>;
}
