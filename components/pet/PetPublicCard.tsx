import Image from "next/image";
import { AlertTriangle, Heart, MapPin, MessageCircle, Phone, ShieldCheck, Sparkles } from "lucide-react";

// Ficha pública de SmartNFC Pet. Componente único para la demostración, la vista previa
// del panel y la futura ruta pública: el diseño aprobado vive solo aquí.
export type PublicPetContact = { id: string; name: string; relation?: string | null; phone?: string | null; whatsapp: boolean; call: boolean; whatsappHref?: string | null; callHref?: string | null };
export type PublicPetView = {
  name: string; species: string; breed?: string | null; age?: string | null;
  photo: string | null; photoAlt: string; traits: string[]; approach: string[];
  lost: boolean; lostSince?: string | null; lostPlace?: string | null; contacts: PublicPetContact[];
};
type Props = {
  pet: PublicPetView;
  as?: "main" | "div";
  preload?: boolean;
  sizes?: string;
  phoneLabel?: string;
  notice?: string;
  onContact?: (kind: "whatsapp" | "call", contact: PublicPetContact) => void;
  footerNote: string;
  // Acción opcional sobre los contactos (ficha pública real: «Encontré a esta mascota»).
  foundAction?: React.ReactNode;
  photoCredit?: { author: string; license: string; source: string };
};

export default function PetPublicCard({ pet, as: Root = "main", preload, sizes = "(max-width: 448px) 100vw, 448px", phoneLabel = "Teléfono", notice, onContact, footerNote, foundAction, photoCredit }: Props) {
  const meta = [pet.species, pet.breed, pet.age].filter(Boolean).join(" · ");
  return <Root className="mx-auto max-w-md pb-10">
    <section className="relative">
      <div className="relative aspect-[4/5] w-full overflow-hidden sm:rounded-b-[2rem]">
        {pet.photo
          ? <Image src={pet.photo} alt={pet.photoAlt} fill preload={preload} loading={preload ? undefined : "eager"} sizes={sizes}
              unoptimized={pet.photo.startsWith("blob:") || pet.photo.startsWith("/api/pet/photo/") || pet.photo.startsWith("https://")} className="object-cover object-[50%_60%]" />
          : <div aria-hidden className="grid h-full w-full place-items-center bg-gradient-to-br from-amber-100 to-amber-300 text-7xl font-extrabold text-amber-900">{pet.name.charAt(0)}</div>}
        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent" />
        <div className="absolute left-4 top-4 flex items-center gap-2 rounded-full bg-white/85 py-1.5 pl-1.5 pr-3 text-xs font-bold backdrop-blur">
          <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="rounded-full" />
          SmartNFC <span className="text-amber-700">Pet</span>
        </div>
        {pet.lost && <p className="absolute right-4 top-4 flex items-center gap-1 rounded-full bg-red-600 px-3 py-1.5 text-xs font-extrabold uppercase tracking-wide text-white">
          <AlertTriangle aria-hidden size={14} /> Extraviado</p>}
        <div className="absolute inset-x-0 bottom-0 p-5 text-white">
          <h1 className="text-5xl font-extrabold tracking-tight">{pet.name}</h1>
          <p className="mt-1 text-base font-medium text-white/90">{meta}</p>
        </div>
      </div>
    </section>

    <div className="space-y-4 px-4 pt-4" aria-live="polite">
      {pet.lost ? <section className="rounded-3xl bg-red-600 p-5 text-white shadow-lg shadow-red-900/20">
        <h2 className="flex items-center gap-2 text-xl font-extrabold"><AlertTriangle aria-hidden /> {pet.name} está perdido</h2>
        <p className="mt-2 leading-relaxed">Su familia lo está buscando. Si lo ves, por favor avísales de inmediato. No lo persigas.</p>
        <p className="mt-3 flex items-start gap-2 rounded-2xl bg-white/15 p-3 text-sm"><MapPin aria-hidden size={18} className="mt-0.5 shrink-0" />
          <span>{pet.lostSince ? <>Visto por última vez el {pet.lostSince}</> : "Última ubicación conocida"}<br /><b>{pet.lostPlace || "Ubicación no indicada"}</b></span></p>
      </section> : <section className="flex gap-3 rounded-3xl bg-white p-5 shadow-sm">
        <Heart aria-hidden className="mt-0.5 shrink-0 text-amber-600" />
        <p className="leading-relaxed"><b>¡Hola! Soy {pet.name}.</b> Si me encontraste solo, gracias por ayudarme a volver a casa. Mi familia estará feliz de saber de mí.</p>
      </section>}

      {pet.traits.length > 0 && <section className="rounded-3xl bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg font-bold"><Sparkles aria-hidden size={20} className="text-amber-600" /> Cómo es {pet.name}</h2>
        <ul className="mt-3 flex flex-wrap gap-2">
          {pet.traits.map(t => <li key={t} className="rounded-full bg-amber-50 px-3 py-1.5 text-sm font-semibold text-amber-900 ring-1 ring-amber-200">{t}</li>)}
        </ul>
      </section>}

      {pet.approach.length > 0 && <section className="rounded-3xl bg-white p-5 shadow-sm">
        <h2 className="flex items-center gap-2 text-lg font-bold"><ShieldCheck aria-hidden size={20} className="text-emerald-700" /> Cómo acercarte con seguridad</h2>
        <ol className="mt-3 space-y-3">
          {pet.approach.map((tip, i) => <li key={tip} className="flex gap-3 leading-snug">
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-800">{i + 1}</span>{tip}</li>)}
        </ol>
      </section>}

      <section className="rounded-3xl bg-[#1c1917] p-5 text-white">
        <h2 className="text-lg font-bold">Contacto autorizado</h2>
        {pet.contacts.length === 0 && <p className="mt-1 text-sm text-stone-300">Sin contactos públicos.</p>}
        {foundAction}
        {pet.contacts.map((c, i) => <div key={c.id} className={i > 0 ? "mt-5 border-t border-white/10 pt-4" : undefined}>
          <p className="mt-1 text-sm text-stone-300">{[c.name, c.relation].filter(Boolean).join(" · ")}</p>
          {c.phone && <p className="mt-1 text-sm text-stone-400">{phoneLabel}: {c.phone}</p>}
          {(c.whatsapp || c.call) && <div className="mt-4 grid gap-3">
            {c.whatsapp && <ContactAction href={onContact ? null : c.whatsappHref} onClick={() => onContact?.("whatsapp", c)}
              className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#25D366] text-base font-bold text-[#06301a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <MessageCircle aria-hidden /> {pet.lost ? "Avisar que lo encontré" : "Escribir por WhatsApp"}
            </ContactAction>}
            {c.call && <ContactAction href={onContact ? null : c.callHref} onClick={() => onContact?.("call", c)}
              className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-white text-base font-bold text-stone-900 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              <Phone aria-hidden /> Llamar a su familia
            </ContactAction>}
          </div>}
        </div>)}
        {notice && <p role="status" className="mt-3 rounded-xl bg-white/10 p-3 text-sm text-stone-200">{notice}</p>}
      </section>
    </div>

    <footer className="mt-8 px-4 text-center text-xs text-stone-500">
      <div className="flex items-center justify-center gap-2 text-sm font-bold text-stone-700">
        <Image src="/brand/smartnfc-icon.png" alt="" width={20} height={20} className="rounded-full" />
        SmartNFC Pet
      </div>
      <p className="mt-1">Identificación inteligente para mascotas · smartnfc.cl</p>
      <p className="mt-3">{footerNote}</p>
      {photoCredit && <p className="mt-1">Foto: <a href={photoCredit.source} className="underline" rel="noopener noreferrer" target="_blank">{photoCredit.author}</a>, {photoCredit.license}</p>}
    </footer>
  </Root>;
}

// Con enlace real (producción habilitada) es un <a>; en simulación o en la demostración, un botón sin navegación.
function ContactAction({ href, onClick, className, children }: { href?: string | null; onClick: () => void; className: string; children: React.ReactNode }) {
  if (href) return <a href={href} target={href.startsWith("https:") ? "_blank" : undefined} rel="noopener noreferrer" className={className}>{children}</a>;
  return <button type="button" onClick={onClick} className={className}>{children}</button>;
}
