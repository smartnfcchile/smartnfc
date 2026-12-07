"use client";
// Demo de SmartNFC Pet con la ficha pública real (PublicPetClient) en modo `demo`:
// sin registrar lecturas, sin geolocalización y con WhatsApp/llamada simulados. Datos ficticios.
import { useState } from "react";
import PublicPetClient from "../../app/pet/[code]/PublicPetClient";
import type { PublicPetView } from "../pet/PetPublicCard";

const BASE: Omit<PublicPetView, "lost"> = {
  name: "Hipólito", species: "Gato", breed: "Doméstico de pelo largo", age: "3 años",
  photo: "/images/mascotas/hipolito.webp", photoAlt: "Hipólito, un gato blanco y naranjo, durmiendo sobre una manta",
  traits: ["Tranquilo", "Curioso", "Le gusta dormir al sol", "Responde a su nombre"],
  approach: [
    "Acércate despacio y agáchate a su altura.",
    "Háblale suave y llámalo por su nombre: Hipólito.",
    "Ofrécele tu mano para que la huela antes de tocarlo.",
    "Si se esconde, no lo persigas: avisa a su familia.",
  ],
  lostSince: "1 de diciembre (ficticio)", lostPlace: "Sector Plaza de Armas (ficticio)",
  contacts: [{ id: "demo", name: "Familia de Hipólito", relation: "Tutora: Valentina (ficticio)", phone: "+56 9 0000 0000",
    whatsapp: true, call: true, whatsappHref: "https://wa.me/56900000000", callHref: "tel:+56900000000" }],
};

export default function HipolitoDemo() {
  const [lost, setLost] = useState(false);
  return (
    <>
      <PublicPetClient key={lost ? "lost" : "home"} code="experience-hipolito" source={null} pet={{ ...BASE, lost }} simulate demo />
      <div className="sticky bottom-0 z-40 border-t border-black/10 bg-white/95 px-4 py-3 backdrop-blur">
        <div className="mx-auto flex max-w-md items-center gap-3">
          <p className="flex-1 text-xs leading-snug text-slate-600"><b>Demostración.</b> {lost ? "Así se ve la ficha cuando el tutor activa el modo extravío." : "Prueba cómo cambia la ficha si Hipólito se pierde."}</p>
          <button type="button" onClick={() => { setLost(v => !v); window.scrollTo({ top: 0 }); }} aria-pressed={lost}
            className={`min-h-11 shrink-0 rounded-xl px-4 text-sm font-bold ${lost ? "bg-slate-900 text-white" : "bg-red-600 text-white"}`}>
            {lost ? "Volver a modo normal" : "Simular extravío"}
          </button>
        </div>
      </div>
    </>
  );
}
