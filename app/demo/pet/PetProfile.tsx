"use client";

import { useState } from "react";
import PetPublicCard from "../../../components/pet/PetPublicCard";
import { simon } from "./data";

type Mode = "normal" | "lost";

export default function PetProfile() {
  const [mode, setMode] = useState<Mode>("normal");
  const [notice, setNotice] = useState("");
  const lost = mode === "lost";
  const simulate = (action: string) => setNotice(`Simulación: ${action}. No se envió ningún mensaje ni se realizó ninguna llamada.`);

  return <div className="min-h-screen bg-[#f6f3ee] text-[#1c1917]">
    {/* Selector exclusivo de demostración: no forma parte de la ficha real. */}
    <div className="sticky top-0 z-20 border-b border-black/10 bg-white/90 backdrop-blur">
      <div className="mx-auto flex max-w-md items-center justify-between gap-3 px-4 py-2">
        <span className="text-[11px] font-bold uppercase tracking-[.12em] text-stone-600">Demostración</span>
        <div role="group" aria-label="Estado de la ficha" className="flex rounded-full bg-stone-200 p-1 text-sm font-semibold">
          {(["normal", "lost"] as const).map(m => <button key={m} type="button" aria-pressed={mode === m}
            onClick={() => { setMode(m); setNotice(""); }}
            className={`min-h-9 rounded-full px-4 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${mode === m ? (m === "lost" ? "bg-red-600 text-white" : "bg-white text-stone-900 shadow") : "text-stone-700"}`}>
            {m === "normal" ? "Normal" : "Extraviado"}
          </button>)}
        </div>
      </div>
    </div>

    <PetPublicCard preload phoneLabel="Teléfono de demostración" notice={notice} footerNote="Ficha de demostración con datos ficticios." photoCredit={simon.photoCredit}
      onContact={kind => simulate(kind === "call" ? "llamada" : lost ? "aviso por WhatsApp de que encontraste a Simón" : "mensaje por WhatsApp")}
      pet={{
        name: simon.name, species: simon.species, breed: simon.breed, age: simon.age, photo: simon.photo, photoAlt: simon.photoAlt,
        traits: simon.traits, approach: simon.approach, lost, lostSince: simon.lost.since, lostPlace: simon.lost.place,
        contacts: [{ id: "demo", name: simon.contact.name, relation: simon.contact.relation, phone: simon.contact.phone, whatsapp: true, call: true }],
      }} />
  </div>;
}
