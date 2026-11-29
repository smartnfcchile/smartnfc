"use client";

import { useState } from "react";
import Image from "next/image";
import { AlertTriangle, Heart, MapPin, MessageCircle, Phone, ShieldCheck, Sparkles } from "lucide-react";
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

    <main className="mx-auto max-w-md pb-10">
      <section className="relative">
        <div className="relative aspect-[4/5] w-full overflow-hidden sm:rounded-b-[2rem]">
          <Image src={simon.photo} alt={simon.photoAlt} fill preload sizes="(max-width: 448px) 100vw, 448px"
            className="object-cover object-[50%_60%]" />
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
          <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-white/85 py-1.5 pl-1.5 pr-3 text-xs font-bold backdrop-blur">
            <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="rounded-full" />
            SmartNFC <span className="text-amber-700">Pet</span>
          </div>
          {lost && <p className="absolute right-4 top-4 flex items-center gap-1 rounded-full bg-red-600 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide text-white">
            <AlertTriangle aria-hidden size={14} /> Extraviado</p>}
          <div className="absolute inset-x-0 bottom-0 p-5 text-white">
            <h1 className="text-5xl font-extrabold tracking-tight">{simon.name}</h1>
            <p className="mt-1 text-base font-medium text-white/90">{simon.species} · {simon.breed} · {simon.age}</p>
          </div>
        </div>
      </section>

      <div className="space-y-4 px-4 pt-4" aria-live="polite">
        {lost ? <section className="rounded-3xl bg-red-600 p-5 text-white shadow-lg shadow-red-900/20">
          <h2 className="flex items-center gap-2 text-xl font-extrabold"><AlertTriangle aria-hidden /> Simón está perdido</h2>
          <p className="mt-2 leading-relaxed">Su familia lo está buscando. Si lo ves, por favor avísales de inmediato. No lo persigas.</p>
          <p className="mt-3 flex items-start gap-2 rounded-2xl bg-white/15 p-3 text-sm"><MapPin aria-hidden size={18} className="mt-0.5 shrink-0" />
            <span>Visto por última vez el {simon.lost.since}<br /><b>{simon.lost.place}</b></span></p>
        </section> : <section className="flex gap-3 rounded-3xl bg-white p-5 shadow-sm">
          <Heart aria-hidden className="mt-0.5 shrink-0 text-amber-600" />
          <p className="leading-relaxed"><b>¡Hola! Soy Simón.</b> Si me encontraste solo, gracias por ayudarme a volver a casa. Mi familia estará feliz de saber de mí.</p>
        </section>}

        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-lg font-bold"><Sparkles aria-hidden size={20} className="text-amber-600" /> Cómo es Simón</h2>
          <ul className="mt-3 flex flex-wrap gap-2">
            {simon.traits.map(t => <li key={t} className="rounded-full bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">{t}</li>)}
          </ul>
        </section>

        <section className="rounded-3xl bg-white p-5 shadow-sm">
          <h2 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck aria-hidden size={20} className="text-emerald-700" /> Cómo acercarte con seguridad</h2>
          <ol className="mt-3 space-y-3">
            {simon.approach.map((tip, i) => <li key={tip} className="flex gap-3 leading-snug">
              <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">{i + 1}</span>{tip}</li>)}
          </ol>
        </section>

        <section className="rounded-3xl bg-[#1c1917] p-5 text-white">
          <h2 className="text-lg font-bold">Contacto autorizado</h2>
          <p className="mt-1 text-sm text-stone-300">{simon.contact.name} · {simon.contact.relation}</p>
          <p className="mt-1 text-sm text-stone-400">Teléfono de demostración: {simon.contact.phone}</p>
          <div className="mt-4 grid gap-3">
            <button type="button" onClick={() => simulate(lost ? "aviso por WhatsApp de que encontraste a Simón" : "mensaje por WhatsApp")}
              className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-base font-bold text-[#06301a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <MessageCircle aria-hidden /> {lost ? "Avisar que lo encontré" : "Escribir por WhatsApp"}
            </button>
            <button type="button" onClick={() => simulate("llamada")}
              className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white text-base font-bold text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <Phone aria-hidden /> Llamar a su familia
            </button>
          </div>
          {notice && <p role="status" className="mt-3 rounded-xl bg-white/10 p-3 text-sm text-stone-200">{notice}</p>}
        </section>
      </div>

      <footer className="mt-8 px-4 text-center text-xs text-stone-500">
        <div className="flex items-center justify-center gap-2 text-sm font-bold text-stone-700">
          <Image src="/brand/smartnfc-icon.png" alt="" width={20} height={20} className="rounded-full" />
          SmartNFC Pet
        </div>
        <p className="mt-1">Identificación inteligente para mascotas · smartnfc.cl</p>
        <p className="mt-3">Ficha de demostración con datos ficticios.</p>
        <p className="mt-1">Foto: <a href={simon.photoCredit.source} className="underline" rel="noopener noreferrer" target="_blank">{simon.photoCredit.author}</a>, {simon.photoCredit.license}</p>
      </footer>
    </main>
  </div>;
}
