"use client";

import { useEffect, useRef, useState } from "react";
import { HandHeart, LocateFixed, MapPin, MessageCircle } from "lucide-react";
import PetPublicCard, { type PublicPetContact, type PublicPetView } from "../../../components/pet/PetPublicCard";
import { foundMessage, mapsLink, withWhatsappText } from "../../../lib/pet/contact-links";

// Ficha pública real. Con simulate (obligatorio fuera de producción) WhatsApp y llamada no abren wa.me ni tel::
// se muestra el enlace exacto que se usaría, sin enviar mensajes ni llamar.
// `demo` (solo SmartNFC Experience): no registra lecturas ni solicita geolocalización. Sin `demo` el comportamiento es el de siempre.
export default function PublicPetClient({ code, source, pet, simulate, demo = false }: { code: string; source: string | null; pet: PublicPetView; simulate: boolean; demo?: boolean }) {
  const [notice, setNotice] = useState("");
  const sent = useRef(false);

  useEffect(() => {
    // Quita la marca de origen de la URL para que una recarga o un enlace compartido no la reutilice.
    if (source) history.replaceState(null, "", location.pathname);
    // Solo cuenta una lectura cuando la ficha se muestra realmente (no en precarga ni pestaña oculta).
    const doc = document as Document & { prerendering?: boolean };
    const send = () => {
      if (demo) return;
      if (sent.current || doc.prerendering || document.visibilityState !== "visible") return;
      sent.current = true;
      fetch("/api/pet/scan", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, s: source }) }).catch(() => {});
    };
    send();
    document.addEventListener("visibilitychange", send);
    document.addEventListener("prerenderingchange", send);
    return () => { document.removeEventListener("visibilitychange", send); document.removeEventListener("prerenderingchange", send); };
  }, [code, source, demo]);

  // En modo demo la simulación es obligatoria (nunca se abren wa.me ni tel:) y los avisos son comerciales.
  const sim = simulate || demo;
  const simulateOpen = (href: string) => setNotice(demo
    ? `Demostración SmartNFC Pet: en una ficha real, quien encuentra a ${pet.name} avisaría a su familia por WhatsApp con un toque. No se envió ningún mensaje.`
    : `Simulación de laboratorio: se abriría WhatsApp (${href}). No se envió ningún mensaje.`);
  return <div className="min-h-screen bg-[#f6f3ee] text-[#1c1917]">
    <PetPublicCard preload pet={pet} notice={notice} footerNote="Ficha publicada por su tutor mediante SmartNFC Pet."
      foundAction={<FoundPet pet={pet} demo={demo} onSimulate={sim ? simulateOpen : undefined} />}
      onContact={sim ? (kind, c) => setNotice(demo
        ? `Demostración SmartNFC Pet: en una ficha real se ${kind === "call" ? "llamaría a la familia" : "abriría WhatsApp con la familia"} de ${pet.name} con un toque. No se envió ningún mensaje ni se realizó ninguna llamada.`
        : `Simulación de laboratorio: ${kind === "call" ? `se abriría ${c.callHref ?? "la llamada"}` : `se abriría WhatsApp (${c.whatsappHref ?? "sin enlace"})`}. No se envió ningún mensaje ni se realizó ninguna llamada.`) : undefined} />
  </div>;
}

type Geo = { kind: "idle" } | { kind: "ask" } | { kind: "locating" } | { kind: "located"; maps: string } | { kind: "fallback"; reason: string };
const GEO_TIMEOUT_MS = 12_000;

// «Encontré a esta mascota». La ubicación se pide solo si la persona pulsa «Compartir mi ubicación»; las coordenadas
// se agregan al mensaje de WhatsApp en este navegador y nunca se envían a SmartNFC. Ante rechazo, error, falta de
// soporte o demora, se ofrece el mismo contacto sin ubicación. Solo usa contactos con WhatsApp autorizado.
function FoundPet({ pet, demo = false, onSimulate }: { pet: PublicPetView; demo?: boolean; onSimulate?: (href: string) => void }) {
  const [geo, setGeo] = useState<Geo>({ kind: "idle" });
  const attempt = useRef(0);
  const contacts = pet.contacts.filter(c => c.whatsapp && c.whatsappHref);
  if (contacts.length === 0) return null;

  const locate = () => {
    if (demo) { setGeo({ kind: "fallback", reason: "Demostración: no se solicitó tu ubicación." }); return; }
    if (typeof navigator === "undefined" || !("geolocation" in navigator) || !window.isSecureContext) {
      setGeo({ kind: "fallback", reason: "Este navegador no permite compartir la ubicación." });
      return;
    }
    const id = ++attempt.current;
    let done = false;
    const finish = (g: Geo) => { if (done || id !== attempt.current) return; done = true; clearTimeout(timer); setGeo(g); };
    // Respaldo propio: el timeout del navegador no corre mientras el aviso de permiso sigue abierto.
    const timer = setTimeout(() => finish({ kind: "fallback", reason: "No pudimos obtener tu ubicación a tiempo." }), GEO_TIMEOUT_MS);
    setGeo({ kind: "locating" });
    navigator.geolocation.getCurrentPosition(
      p => { const maps = mapsLink(p.coords.latitude, p.coords.longitude); finish(maps ? { kind: "located", maps } : { kind: "fallback", reason: "No pudimos obtener tu ubicación." }); },
      e => finish({ kind: "fallback", reason: e.code === e.PERMISSION_DENIED ? "No se compartió la ubicación." : "No pudimos obtener tu ubicación." }),
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS - 1_000, maximumAge: 60_000 },
    );
  };
  const skip = () => { attempt.current++; setGeo({ kind: "fallback", reason: "Elegiste no compartir la ubicación." }); };

  const btn = "flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl text-base font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
  if (geo.kind === "idle") return <button type="button" onClick={() => setGeo({ kind: "ask" })} className={`${btn} mt-4 bg-amber-500 text-[#1c1917]`}>
    <HandHeart aria-hidden /> Encontré a esta mascota
  </button>;

  return <div className="mt-4 rounded-2xl bg-white/10 p-4" aria-live="polite">
    <p className="flex items-center gap-2 font-bold"><MapPin aria-hidden size={18} /> Avisa a su familia</p>
    {geo.kind === "ask" && <>
      <p className="mt-2 text-sm text-stone-200">Si quieres, agrega tu ubicación actual al mensaje de WhatsApp. Solo la recibe la familia en ese mensaje; SmartNFC no la guarda ni la recibe.</p>
      <div className="mt-3 grid gap-2">
        <button type="button" onClick={locate} className={`${btn} bg-amber-500 text-[#1c1917]`}><LocateFixed aria-hidden /> Compartir mi ubicación</button>
        <button type="button" onClick={skip} className={`${btn} bg-white/15 text-white`}>Continuar sin ubicación</button>
      </div>
    </>}
    {geo.kind === "locating" && <>
      <p className="mt-2 text-sm text-stone-200">Obteniendo tu ubicación… Si tu navegador lo pregunta, elige si la compartes.</p>
      <button type="button" onClick={skip} className={`${btn} mt-3 bg-white/15 text-white`}>Continuar sin ubicación</button>
    </>}
    {(geo.kind === "located" || geo.kind === "fallback") && <>
      <p className="mt-2 text-sm text-stone-200">{geo.kind === "located" ? "Ubicación lista: se incluirá como enlace de Google Maps en el mensaje." : `${geo.reason} Puedes avisar igual por WhatsApp.`}</p>
      <div className="mt-3 grid gap-2">
        {contacts.map(c => <FoundLink key={c.id} contact={c} href={withWhatsappText(c.whatsappHref, foundMessage(pet.name, pet.lost, geo.kind === "located" ? geo.maps : null))}
          withLocation={geo.kind === "located"} onSimulate={onSimulate} className={`${btn} bg-[#25D366] text-[#06301a]`} />)}
      </div>
      {geo.kind === "located" && <button type="button" onClick={skip} className="mt-2 min-h-11 w-full text-sm font-semibold text-stone-300 underline">Enviar sin ubicación</button>}
    </>}
  </div>;
}

function FoundLink({ contact, href, withLocation, onSimulate, className }: { contact: PublicPetContact; href: string | null; withLocation: boolean; onSimulate?: (href: string) => void; className: string }) {
  if (!href) return null;
  const label = <><MessageCircle aria-hidden /> {withLocation ? "Enviar ubicación" : "Avisar"} a {contact.name}</>;
  if (onSimulate) return <button type="button" onClick={() => onSimulate(href)} className={className}>{label}</button>;
  return <a href={href} target="_blank" rel="noopener noreferrer" className={className}>{label}</a>;
}
