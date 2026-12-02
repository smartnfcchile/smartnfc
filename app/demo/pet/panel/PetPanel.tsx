"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import Image from "next/image";
import QRCode from "qrcode";
import {
  AlertTriangle, BarChart3, Camera, Check, Copy, Download, Eye, IdCard, MapPin, Nfc, Plus, QrCode, ShieldCheck, UserRound, X,
} from "lucide-react";
import PetPublicCard from "../../../../components/pet/PetPublicCard";
import PetDigitalCard from "../../../../components/pet/PetDigitalCard";
import { initialPets, photoCredits, type Pet, type TagStatus, type Visibility } from "./panel-data";

// Con `live`, cada operación se ejecuta en el servidor y el panel se actualiza con los datos
// persistidos que devuelve. Sin `live` es la demostración aprobada, con estado local.
export type PanelResult = { ok: true; pets: Pet[] } | { ok: false; error: string };
export type PetDraft = { name: string; species?: string; breed: string; age: string; traits?: string[]; approach?: string[] };
export type TagCodes = { publicCode: string; activationCode: string };
export type PanelActions = {
  savePet: (petId: string, data: PetDraft) => Promise<PanelResult>;
  setPhoto: (petId: string, photo: string) => Promise<PanelResult>;
  removePhoto?: (petId: string) => Promise<PanelResult>;
  setVisibility: (petId: string, visibility: Visibility) => Promise<PanelResult>;
  setLost: (petId: string, lost: boolean, place?: string) => Promise<PanelResult>;
  addContact: (petId: string, input: { name: string; relation: string; phone: string; consent: boolean }) => Promise<PanelResult>;
  setContact: (contactId: string, flags: { visible: boolean; whatsapp: boolean; call: boolean }) => Promise<PanelResult>;
  revokeContact: (contactId: string) => Promise<PanelResult>;
  createPet: (input: PetDraft & { species: string }) => Promise<PanelResult>;
  claimTag: (codes: TagCodes, target: { petId: string } | { newPet: PetDraft & { species: string } }) => Promise<PanelResult>;
  setTagStatus: (tagId: string, action: "suspend" | "reactivate") => Promise<PanelResult>;
  replaceTag: (tagId: string, codes: TagCodes) => Promise<PanelResult>;
};
// photoUploads: el entorno tiene almacenamiento de fotos; si no, la ficha usa la inicial de la mascota.
type Live = { actions: PanelActions; userName: string; photoUploads?: boolean };
const PHOTO_MAX_BYTES = 2 * 1024 * 1024;
// Carga mediante el Route Handler /api/pet/photo (multipart); devuelve el panel persistido o un error legible.
async function uploadPhoto(petId: string, file: File): Promise<PanelResult> {
  if (file.size > PHOTO_MAX_BYTES) return { ok: false, error: "La imagen supera 2 MB." };
  const body = new FormData(); body.set("petId", petId); body.set("file", file);
  try {
    const r = await fetch("/api/pet/photo", { method: "POST", body });
    return await r.json() as PanelResult;
  } catch { return { ok: false, error: "No se pudo subir la foto. Revisa tu conexión." }; }
}
type Run = (p: Promise<PanelResult>, ok: string) => Promise<boolean>;

type Tab = "perfil" | "contactos" | "chapita" | "lecturas";
const tabs: { id: Tab; label: string }[] = [
  { id: "perfil", label: "Perfil" }, { id: "contactos", label: "Contactos" }, { id: "chapita", label: "Chapita y QR" }, { id: "lecturas", label: "Lecturas" },
];
const tagLabel: Record<TagStatus, { text: string; cls: string }> = {
  activa: { text: "Chapita activa", cls: "bg-emerald-50 text-emerald-800 ring-emerald-200" },
  "sin-vincular": { text: "Sin vincular", cls: "bg-stone-100 text-stone-700 ring-stone-300" },
  pausada: { text: "Pausada", cls: "bg-amber-50 text-amber-900 ring-amber-200" },
};
const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const input = "mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-base outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-200";
const card = "rounded-3xl bg-white p-5 shadow-sm";
const primary = `min-h-12 rounded-2xl bg-amber-600 font-bold text-white disabled:opacity-60 ${focus}`;

function PetPhoto({ pet, sizes, className = "", eager }: { pet: Pet; sizes: string; className?: string; eager?: boolean }) {
  if (!pet.photo) return <div aria-hidden className={`grid h-full w-full place-items-center bg-gradient-to-br from-amber-100 to-amber-300 text-3xl font-extrabold text-amber-900 ${className}`}>{pet.name.charAt(0)}</div>;
  return <Image src={pet.photo} alt={pet.photoAlt} fill sizes={sizes} unoptimized={pet.photo.startsWith("blob:") || pet.photo.startsWith("/api/pet/photo/") || pet.photo.startsWith("https://")} loading={eager ? "eager" : undefined} className={`object-cover ${className}`} />;
}

function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  return <dialog ref={ref} onClose={onClose} aria-label={title}
    className="m-auto w-[min(100%-2rem,28rem)] rounded-3xl bg-[#f6f3ee] p-0 text-[#1c1917] shadow-2xl backdrop:bg-black/50">
    {open && <div className="p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className={`grid size-10 place-items-center rounded-full bg-white ${focus}`}><X size={18} aria-hidden /></button>
      </div>
      {children}
    </div>}
  </dialog>;
}

function Toggle({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return <label className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-1">
    <span><span className="font-medium">{label}</span>{hint && <span className="block text-sm text-stone-500">{hint}</span>}</span>
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} className="peer sr-only" />
    <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full bg-stone-300 transition peer-checked:bg-emerald-600 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-600 after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:shadow after:transition peer-checked:after:translate-x-5" />
  </label>;
}

const noSubscribe = () => () => {};

function CodesFields({ codes, setCodes }: { codes: TagCodes; setCodes: (c: TagCodes) => void }) {
  return <div className="grid gap-3 sm:grid-cols-2">
    <label className="font-medium">Código público<input className={`${input} font-mono uppercase`} value={codes.publicCode} autoComplete="off"
      onChange={e => setCodes({ ...codes, publicCode: e.target.value })} required /></label>
    <label className="font-medium">Código privado<input className={`${input} font-mono uppercase`} value={codes.activationCode} autoComplete="off"
      onChange={e => setCodes({ ...codes, activationCode: e.target.value })} required /></label>
  </div>;
}

export default function PetPanel({ initial = initialPets, live }: { initial?: Pet[]; live?: Live }) {
  const [pets, setPets] = useState(initial);
  const [selectedId, setSelectedId] = useState(initial[0]?.id ?? "");
  const [tab, setTab] = useState<Tab>("perfil");
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<null | "lost" | "found" | "preview" | "add">(null);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);
  const pet = pets.find(p => p.id === selectedId) ?? pets[0];
  const update = (patch: Partial<Pet>) => setPets(ps => ps.map(p => p.id === pet.id ? { ...p, ...patch } : p));
  const say = (msg: string) => setToast(live ? msg : `${msg} (solo en esta demostración)`);
  const run: Run = async (p, ok) => {
    setBusy(true);
    try {
      const r = await p;
      if (!r.ok) { setToast(r.error); return false; }
      setPets(r.pets); say(ok); return true;
    } catch { setToast("No se pudo guardar. Intenta nuevamente."); return false; } finally { setBusy(false); }
  };
  const firstName = live ? live.userName.split(" ")[0] : "Camila";

  return <div className={`bg-[#f6f3ee] text-[#1c1917] ${live ? "sm:overflow-hidden sm:rounded-3xl" : "min-h-screen"}`}>
    <header className={`${live ? "" : "sticky top-0 z-20 "}border-b border-black/10 bg-white/90 backdrop-blur`}>
      <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Image src="/brand/smartnfc-icon.png" alt="" width={24} height={24} className="rounded-full" />
          SmartNFC <span className="text-amber-700">Pet</span>
        </div>
        <div className="flex items-center gap-2">
          {!live && <span className="rounded-full bg-stone-200 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[.12em] text-stone-600">Demostración</span>}
          <span className="grid size-9 place-items-center rounded-full bg-amber-100 text-amber-900" title={live ? live.userName : "Camila (ficticio)"}><UserRound size={18} aria-label={live ? `Cuenta de ${live.userName}` : "Cuenta de demostración"} /></span>
        </div>
      </div>
    </header>

    <main className="mx-auto max-w-3xl px-4 pb-12 pt-5">
      <h1 className="text-3xl font-extrabold tracking-tight">Mis mascotas</h1>
      <p className="mt-1 text-stone-600">Hola, {firstName}. Administra sus fichas y chapitas.</p>

      <ul className="-mx-4 mt-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2" aria-label="Listado de mascotas">
        {pets.map(p => <li key={p.id} className="snap-start">
          <button type="button" aria-pressed={p.id === pet?.id} onClick={() => { setSelectedId(p.id); setToast(""); }}
            className={`flex w-60 items-center gap-3 rounded-3xl bg-white p-3 text-left shadow-sm ring-2 transition ${p.id === pet?.id ? "ring-amber-500" : "ring-transparent"} ${focus}`}>
            <span className="relative size-16 shrink-0 overflow-hidden rounded-2xl"><PetPhoto pet={{ ...p, photoAlt: "" }} sizes="64px" eager /></span>
            <span className="min-w-0">
              <span className="flex items-center gap-1.5 font-bold">{p.name}{p.lost && <span className="rounded-full bg-red-600 px-1.5 text-[10px] font-extrabold uppercase text-white">Extraviado</span>}</span>
              <span className="block truncate text-sm text-stone-600">{p.breed} · {p.age}</span>
              <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${tagLabel[p.tag.status].cls}`}>{tagLabel[p.tag.status].text}</span>
            </span>
          </button>
        </li>)}
        <li className="snap-start">
          <button type="button" onClick={() => setDialog("add")}
            className={`flex h-full min-h-[5.5rem] w-40 flex-col items-center justify-center gap-1 rounded-3xl border-2 border-dashed border-stone-300 font-semibold text-stone-700 ${focus}`}>
            <Plus aria-hidden /> Agregar mascota
          </button>
        </li>
      </ul>

      {!pet ? <section className={`${card} mt-4 text-center`}>
        <p className="font-bold">Aún no tienes mascotas.</p>
        <p className="mt-1 text-stone-600">Activa la chapita de tu mascota para crear su ficha.</p>
      </section> : <>
      <section className={`mt-4 overflow-hidden rounded-3xl shadow-sm ${pet.lost ? "bg-red-600 text-white" : "bg-white"}`}>
        <div className="flex items-center gap-4 p-5">
          <span className="relative size-20 shrink-0 overflow-hidden rounded-2xl"><PetPhoto pet={pet} sizes="80px" eager /></span>
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl font-extrabold">{pet.name}</h2>
            <p className={pet.lost ? "text-white/90" : "text-stone-600"}>{pet.species} · {pet.breed} · {pet.age}</p>
          </div>
        </div>
        <div className={`flex flex-col gap-3 border-t p-5 sm:flex-row sm:items-center sm:justify-between ${pet.lost ? "border-white/20" : "border-stone-100"}`}>
          <p className="flex items-start gap-2">
            {pet.lost ? <><AlertTriangle aria-hidden className="mt-0.5 shrink-0" /><span><b>Modo extraviado activo.</b> Su ficha muestra la alerta y la última ubicación conocida.</span></>
              : <><ShieldCheck aria-hidden className="mt-0.5 shrink-0 text-emerald-700" /><span>Ficha en modo normal.</span></>}
          </p>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <button type="button" onClick={() => setDialog("preview")}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 font-bold sm:whitespace-nowrap ${pet.lost ? "bg-white/15" : "bg-stone-100"} ${focus}`}><Eye size={18} aria-hidden /> Ver ficha</button>
            <button type="button" onClick={() => setDialog(pet.lost ? "found" : "lost")}
              className={`flex min-h-11 items-center justify-center gap-2 rounded-2xl px-4 font-bold sm:whitespace-nowrap ${pet.lost ? "bg-white text-red-700" : "bg-red-600 text-white"} ${focus}`}>
              {pet.lost ? <><Check size={18} aria-hidden /> Ya apareció</> : <><AlertTriangle size={18} aria-hidden /> Reportar extravío</>}
            </button>
          </div>
        </div>
      </section>

      <div role="tablist" aria-label="Secciones de la mascota" className="mt-5 flex gap-1 overflow-x-auto rounded-full bg-stone-200 p-1">
        {tabs.map(t => <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="tab-panel" onClick={() => setTab(t.id)}
          className={`min-h-10 flex-1 whitespace-nowrap rounded-full px-3 text-sm font-semibold ${tab === t.id ? "bg-white shadow" : "text-stone-700"} ${focus}`}>{t.label}</button>)}
      </div>

      <div id="tab-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="mt-4 space-y-4">
        {tab === "perfil" && <ProfileTab key={pet.id} pet={pet} live={live} run={run} busy={busy} onSave={patch => { update(patch); say("Perfil guardado"); }} />}
        {tab === "contactos" && <ContactsTab key={pet.id} pet={pet} update={update} live={live} run={run} busy={busy} />}
        {tab === "chapita" && <TagTab key={pet.id} pet={pet} update={update} say={say} live={live} run={run} busy={busy} />}
        {tab === "lecturas" && <StatsTab pet={pet} live={!!live} />}
      </div>
      </>}

      <p role="status" aria-live="polite" className={`fixed inset-x-4 bottom-4 z-30 mx-auto max-w-md rounded-2xl bg-[#1c1917] p-4 text-sm text-white shadow-xl transition ${toast ? "opacity-100" : "pointer-events-none opacity-0"}`}>
        {toast}{toast && <button type="button" onClick={() => setToast("")} className="ml-2 min-h-9 px-1 font-semibold underline">Cerrar</button>}
      </p>

      <footer className="mt-10 text-center text-xs text-stone-500">
        <p className="text-sm font-bold text-stone-700">SmartNFC Pet</p>
        <p className="mt-1">{live ? "Los cambios se guardan en tu cuenta." : "Panel de demostración con datos ficticios. Nada se guarda ni se envía."}</p>
        {!live && <p className="mt-1">{photoCredits}</p>}
      </footer>
    </main>

    {pet && <>
    <LostDialog open={dialog === "lost"} pet={pet} busy={busy} live={!!live} onClose={() => setDialog(null)}
      onConfirm={async place => {
        if (live) { if (await run(live.actions.setLost(pet.id, true, place), `Modo extraviado activado para ${pet.name}`)) setDialog(null); return; }
        update({ lost: true, lostPlace: place, lostSince: new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long" }).format(new Date()) }); setDialog(null); say(`Modo extraviado activado para ${pet.name}`);
      }} />
    <Modal open={dialog === "found"} onClose={() => setDialog(null)} title={`¿${pet.name} ya está en casa?`}>
      <p className="text-stone-700">La ficha pública volverá al modo normal y se ocultará la alerta de extravío.</p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setDialog(null)} className={`min-h-12 rounded-2xl bg-white font-bold ${focus}`}>Cancelar</button>
        <button type="button" disabled={busy} onClick={async () => {
          if (live) { if (await run(live.actions.setLost(pet.id, false), `${pet.name} volvió a modo normal`)) setDialog(null); return; }
          update({ lost: false }); setDialog(null); say(`${pet.name} volvió a modo normal`);
        }} className={`min-h-12 rounded-2xl bg-emerald-700 font-bold text-white disabled:opacity-60 ${focus}`}>Sí, desactivar</button>
      </div>
    </Modal>
    <Modal open={dialog === "preview"} onClose={() => setDialog(null)} title="Vista previa de la ficha pública"><PublicPreview pet={pet} /></Modal>
    </>}
    <AddDialog open={dialog === "add"} live={live} busy={busy} onClose={() => setDialog(null)}
      onAdd={async (draft, codes) => {
        if (live) {
          const before = new Set(pets.map(p => p.id));
          setBusy(true);
          try {
            const r = await (codes ? live.actions.claimTag(codes, { newPet: draft }) : live.actions.createPet(draft));
            if (!r.ok) { setToast(r.error); return; }
            setPets(r.pets); setSelectedId(r.pets.find(p => !before.has(p.id))?.id ?? selectedId); setTab("perfil"); setDialog(null); say(`${draft.name} agregado`);
          } catch { setToast("No se pudo guardar. Intenta nuevamente."); } finally { setBusy(false); }
          return;
        }
        const id = `pet-${Date.now()}`;
        const p: Pet = { id, name: draft.name, species: draft.species, breed: draft.breed || "Mestizo", age: draft.age || "Sin indicar", photo: null, photoAlt: "",
          traits: [], approach: [], lost: false, lostPlace: "", lostSince: "",
          tag: { status: "sin-vincular", code: `PET-${id.slice(-4).toUpperCase()}`, lastRead: "Sin lecturas" },
          contacts: [{ id: "c1", name: "Camila (ficticio)", relation: "Tutora", phone: "+56 9 0000 0000", whatsapp: true, call: true, visible: true }],
          visibility: { breed: true, age: true, traits: true, approach: true }, reads7d: [0, 0, 0, 0, 0, 0, 0], reads30d: 0, readsTotal: 0 };
        setPets(ps => [...ps, p]); setSelectedId(p.id); setTab("perfil"); setDialog(null); say(`${p.name} agregado`);
      }} />
  </div>;
}

function ProfileTab({ pet, onSave, live, run, busy }: { pet: Pet; onSave: (patch: Partial<Pet>) => void; live?: Live; run: Run; busy: boolean }) {
  const [draft, setDraft] = useState({ name: pet.name, breed: pet.breed, age: pet.age, traits: pet.traits.join(", "), approach: pet.approach.join("\n") });
  const [pendingPhoto, setPendingPhoto] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const set = (k: keyof typeof draft) => (e: { target: { value: string } }) => setDraft(d => ({ ...d, [k]: e.target.value }));
  const discardPhoto = () => { if (pendingPhoto?.startsWith("blob:")) URL.revokeObjectURL(pendingPhoto); setPendingPhoto(null); setPendingFile(null); };
  const pickFile = (f: File | undefined) => {
    if (!f) return;
    if (f.size > PHOTO_MAX_BYTES) { void run(Promise.resolve({ ok: false, error: "La imagen supera 2 MB." }), ""); return; }
    discardPhoto(); setPendingFile(f); setPendingPhoto(URL.createObjectURL(f));
  };

  return <>
    <section className={card}>
      <h3 className="flex items-center gap-2 text-lg font-bold"><Camera size={20} aria-hidden className="text-amber-600" /> Fotografía</h3>
      <div className="mt-3 flex items-center gap-4">
        <span className="relative size-28 shrink-0 overflow-hidden rounded-3xl ring-4 ring-amber-100">
          <PetPhoto pet={pendingPhoto ? { ...pet, photo: pendingPhoto, photoAlt: `Nueva foto propuesta para ${pet.name}` } : pet} sizes="112px" eager />
        </span>
        {pendingPhoto ? <div className="grid gap-2">
          <p className="text-sm text-stone-600">Vista previa de la nueva foto.</p>
          <button type="button" disabled={busy} onClick={async () => {
            if (live) {
              const saved = pendingFile && await run(uploadPhoto(pet.id, pendingFile), "Foto actualizada");
              if (saved) discardPhoto();
              return;
            }
            onSave({ photo: pendingPhoto, photoAlt: `Foto de ${pet.name}` }); setPendingPhoto(null);
          }} className={`min-h-11 rounded-2xl bg-[#1c1917] px-4 font-bold text-white disabled:opacity-60 ${focus}`}>Usar esta foto</button>
          <button type="button" onClick={discardPhoto} className={`min-h-11 rounded-2xl bg-stone-100 px-4 font-bold ${focus}`}>Descartar</button>
        </div> : live ? <div className="grid gap-2">
          {live.photoUploads && <label className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl bg-stone-100 px-4 font-bold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-600`}>
            <Camera size={18} aria-hidden /> {pet.photo ? "Cambiar foto" : "Subir foto"}
            {/* Sin HEIC en accept: iPhone convierte la foto a JPG al elegirla. */}
            <input type="file" accept="image/jpeg,image/png,image/webp,image/avif" className="sr-only" onChange={e => { pickFile(e.target.files?.[0]); e.target.value = ""; }} />
          </label>}
          {pet.photo && live.actions.removePhoto && <button type="button" disabled={busy} onClick={() => void run(live.actions.removePhoto!(pet.id), "Foto eliminada")}
            className={`min-h-11 rounded-2xl px-1 text-left text-sm font-semibold text-red-700 underline disabled:opacity-60 ${focus}`}>Eliminar foto</button>}
        </div> : <label className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl bg-stone-100 px-4 font-bold has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-600`}>
          <Camera size={18} aria-hidden /> Cambiar foto
          <input type="file" accept="image/*" className="sr-only" onChange={e => { const f = e.target.files?.[0]; if (f) setPendingPhoto(URL.createObjectURL(f)); e.target.value = ""; }} />
        </label>}
      </div>
      <p className="mt-3 text-xs text-stone-500">{live ? (live.photoUploads
        ? "JPG, PNG, WebP o AVIF de hasta 2 MB. Se convierte a WebP, se corrige su orientación y se eliminan sus metadatos, incluida la ubicación GPS."
        : "La carga de fotos estará disponible próximamente. Mientras tanto, la ficha muestra la inicial de tu mascota.") : "La imagen solo se muestra en tu navegador; no se sube a ningún servidor."}</p>
    </section>

    <form className={`${card} grid gap-4`} onSubmit={e => {
      e.preventDefault();
      const data = { name: draft.name.trim() || pet.name, breed: draft.breed.trim(), age: draft.age.trim(),
        traits: draft.traits.split(",").map(s => s.trim()).filter(Boolean), approach: draft.approach.split("\n").map(s => s.trim()).filter(Boolean) };
      if (live) { void run(live.actions.savePet(pet.id, data), "Perfil guardado"); return; }
      onSave(data);
    }}>
      <h3 className="text-lg font-bold">Datos de {pet.name}</h3>
      <label className="font-medium">Nombre<input className={input} value={draft.name} onChange={set("name")} required /></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="font-medium">Raza<input className={input} value={draft.breed} onChange={set("breed")} /></label>
        <label className="font-medium">Edad<input className={input} value={draft.age} onChange={set("age")} /></label>
      </div>
      <label className="font-medium">Características<span className="block text-sm font-normal text-stone-500">Separadas por comas</span>
        <input className={input} value={draft.traits} onChange={set("traits")} /></label>
      <label className="font-medium">Cómo acercarse con seguridad<span className="block text-sm font-normal text-stone-500">Una recomendación por línea</span>
        <textarea className={`${input} min-h-28`} value={draft.approach} onChange={set("approach")} /></label>
      <button type="submit" disabled={busy} className={primary}>Guardar cambios</button>
    </form>
  </>;
}

function ContactsTab({ pet, update, live, run, busy }: { pet: Pet; update: (patch: Partial<Pet>) => void; live?: Live; run: Run; busy: boolean }) {
  const [form, setForm] = useState({ name: "", relation: "", phone: "", consent: false });
  const setContact = (id: string, patch: Partial<Pet["contacts"][number]>) => {
    if (live) {
      const c = { ...pet.contacts.find(x => x.id === id)!, ...patch };
      void run(live.actions.setContact(id, { visible: c.visible, whatsapp: c.whatsapp, call: c.call }), "Contacto actualizado");
      return;
    }
    update({ contacts: pet.contacts.map(c => c.id === id ? { ...c, ...patch } : c) });
  };
  const setVis = (k: keyof Visibility) => (v: boolean) => {
    const visibility = { ...pet.visibility, [k]: v };
    if (live) { void run(live.actions.setVisibility(pet.id, visibility), "Visibilidad actualizada"); return; }
    update({ visibility });
  };
  return <>
    {pet.contacts.map(c => <section key={c.id} className={card}>
      <div className="flex items-start justify-between gap-3">
        <div><h3 className="font-bold">{c.name}</h3><p className="text-sm text-stone-600">{c.relation} · {c.phone}</p></div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${c.revoked ? "bg-red-50 text-red-800" : c.visible ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>{c.revoked ? "Consentimiento revocado" : c.visible ? "Público" : "Oculto"}</span>
      </div>
      {!c.revoked && <div className="mt-3 divide-y divide-stone-100">
        <Toggle label="Mostrar en la ficha pública" checked={c.visible} disabled={busy} onChange={v => setContact(c.id, { visible: v })} />
        <Toggle label="Botón de WhatsApp" checked={c.whatsapp} disabled={busy} onChange={v => setContact(c.id, { whatsapp: v })} />
        <Toggle label="Botón de llamada" checked={c.call} disabled={busy} onChange={v => setContact(c.id, { call: v })} />
      </div>}
      {live && !c.revoked && <button type="button" disabled={busy} onClick={() => void run(live.actions.revokeContact(c.id), "Consentimiento revocado")}
        className={`mt-3 min-h-11 rounded-2xl px-1 text-sm font-semibold text-red-700 underline disabled:opacity-60 ${focus}`}>Revocar consentimiento</button>}
    </section>)}
    {live && <form className={`${card} grid gap-3`} onSubmit={async e => {
      e.preventDefault();
      if (await run(live.actions.addContact(pet.id, form), "Contacto agregado")) setForm({ name: "", relation: "", phone: "", consent: false });
    }}>
      <h3 className="text-lg font-bold">Agregar contacto</h3>
      <div className="grid grid-cols-2 gap-3">
        <label className="font-medium">Nombre<input className={input} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} required /></label>
        <label className="font-medium">Relación<input className={input} value={form.relation} onChange={e => setForm({ ...form, relation: e.target.value })} placeholder="Ej.: Familiar" /></label>
      </div>
      <label className="font-medium">Teléfono<input className={input} type="tel" value={form.phone} onChange={e => setForm({ ...form, phone: e.target.value })} placeholder="+56 9 0000 0000" required /></label>
      <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 size-5 accent-amber-600" checked={form.consent} onChange={e => setForm({ ...form, consent: e.target.checked })} required />
        <span>Declaro que esta persona aceptó ser contacto de {pet.name}. Podrá revocarse en cualquier momento.</span></label>
      <p className="text-xs text-stone-500">El contacto queda oculto hasta que actives su visibilidad. <b>Importante:</b> al mostrarlo en la ficha pública, su teléfono y los botones autorizados (WhatsApp o llamada) quedan accesibles para cualquier persona que lea la chapita.</p>
      <button type="submit" disabled={busy} className={primary}>Agregar contacto</button>
    </form>}
    <section className={card}>
      <h3 className="text-lg font-bold">Visibilidad pública</h3>
      <p className="text-sm text-stone-600">Elige qué ve quien escanea la chapita.</p>
      <div className="mt-2 divide-y divide-stone-100">
        <Toggle label="Raza" checked={pet.visibility.breed} disabled={busy} onChange={setVis("breed")} />
        <Toggle label="Edad" checked={pet.visibility.age} disabled={busy} onChange={setVis("age")} />
        <Toggle label="Características" checked={pet.visibility.traits} disabled={busy} onChange={setVis("traits")} />
        <Toggle label="Recomendaciones para acercarse" checked={pet.visibility.approach} disabled={busy} onChange={setVis("approach")} />
      </div>
    </section>
  </>;
}

function TagTab({ pet, update, say, live, run, busy }: { pet: Pet; update: (patch: Partial<Pet>) => void; say: (m: string) => void; live?: Live; run: Run; busy: boolean }) {
  const [qr, setQr] = useState("");
  const [codes, setCodes] = useState<TagCodes>({ publicCode: "", activationCode: "" });
  const [replacing, setReplacing] = useState(false);
  const origin = useSyncExternalStore(noSubscribe, () => window.location.origin, () => "");
  const url = live ? (pet.tag.code && origin ? `${origin}/pet/${pet.tag.code}?s=qr` : "") : `http://localhost:3100/demo/pet?mascota=${pet.tag.code}`;
  // Enlace para grabar en la chapita NFC: misma ficha, marcada como lectura NFC.
  const nfcUrl = live && pet.tag.code && origin ? `${origin}/pet/${pet.tag.code}?s=nfc` : "";
  const copyNfc = async () => {
    try { await navigator.clipboard.writeText(nfcUrl); say("Enlace NFC copiado"); } catch { say("No se pudo copiar. Selecciona y copia el enlace manualmente."); }
  };
  useEffect(() => { if (url) QRCode.toDataURL(url, { width: 512, margin: 1, color: { dark: "#1c1917", light: "#ffffff" } }).then(setQr); }, [url]);
  const status = pet.tag.status;
  const tagId = pet.tag.id;
  const codesDone = async (p: Promise<PanelResult>, ok: string) => { if (await run(p, ok)) { setCodes({ publicCode: "", activationCode: "" }); setReplacing(false); } };
  return <>
    <section className={card}>
      <h3 className="flex items-center gap-2 text-lg font-bold"><Nfc size={20} aria-hidden className="text-amber-600" /> Chapita NFC</h3>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm">
        <div className="rounded-2xl bg-stone-50 p-3"><dt className="text-stone-500">Estado</dt><dd className="mt-0.5 font-bold">{tagLabel[status].text}</dd></div>
        <div className="rounded-2xl bg-stone-50 p-3"><dt className="text-stone-500">Código</dt><dd className="mt-0.5 font-mono font-bold">{pet.tag.code || "—"}</dd></div>
        <div className="col-span-2 rounded-2xl bg-stone-50 p-3"><dt className="text-stone-500">Última lectura</dt><dd className="mt-0.5 font-bold">{pet.tag.lastRead}</dd></div>
      </dl>
      {live ? <div className="mt-4 grid gap-3">
        {status === "sin-vincular" && <form className="grid gap-3" onSubmit={e => { e.preventDefault(); void codesDone(live.actions.claimTag(codes, { petId: pet.id }), "Chapita vinculada"); }}>
          <p className="text-sm text-stone-600">Ingresa los códigos impresos en el empaque de la chapita.</p>
          <CodesFields codes={codes} setCodes={setCodes} />
          <button type="submit" disabled={busy} className={primary}>Vincular chapita</button>
        </form>}
        {status === "activa" && tagId && <button type="button" disabled={busy} onClick={() => void run(live.actions.setTagStatus(tagId, "suspend"), "Chapita pausada")}
          className={`min-h-12 w-full rounded-2xl bg-stone-100 font-bold disabled:opacity-60 ${focus}`}>Pausar chapita</button>}
        {status === "pausada" && tagId && <button type="button" disabled={busy} onClick={() => void run(live.actions.setTagStatus(tagId, "reactivate"), "Chapita reactivada")}
          className={`min-h-12 w-full rounded-2xl bg-emerald-700 font-bold text-white disabled:opacity-60 ${focus}`}>Reactivar chapita</button>}
        {status !== "sin-vincular" && tagId && (replacing
          ? <form className="grid gap-3 rounded-2xl bg-stone-50 p-4" onSubmit={e => { e.preventDefault(); void codesDone(live.actions.replaceTag(tagId, codes), "Chapita repuesta"); }}>
              <p className="text-sm text-stone-600">La chapita actual dejará de funcionar y la nueva quedará asociada a {pet.name}.</p>
              <CodesFields codes={codes} setCodes={setCodes} />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={() => setReplacing(false)} className={`min-h-12 rounded-2xl bg-white font-bold ${focus}`}>Cancelar</button>
                <button type="submit" disabled={busy} className={primary}>Reponer</button>
              </div>
            </form>
          : <button type="button" onClick={() => setReplacing(true)} className={`min-h-11 rounded-2xl px-1 text-sm font-semibold underline ${focus}`}>Reponer chapita perdida o dañada</button>)}
      </div> : <div className="mt-4">
        {status === "sin-vincular" && <button type="button" onClick={() => { update({ tag: { ...pet.tag, status: "activa" } }); say("Chapita vinculada"); }}
          className={`min-h-12 w-full rounded-2xl bg-amber-600 font-bold text-white ${focus}`}>Vincular chapita (simulado)</button>}
        {status === "activa" && <button type="button" onClick={() => { update({ tag: { ...pet.tag, status: "pausada" } }); say("Chapita pausada"); }}
          className={`min-h-12 w-full rounded-2xl bg-stone-100 font-bold ${focus}`}>Pausar chapita</button>}
        {status === "pausada" && <button type="button" onClick={() => { update({ tag: { ...pet.tag, status: "activa" } }); say("Chapita reactivada"); }}
          className={`min-h-12 w-full rounded-2xl bg-emerald-700 font-bold text-white ${focus}`}>Reactivar chapita</button>}
      </div>}
    </section>
    {url ? <section className={card}>
      <h3 className="flex items-center gap-2 text-lg font-bold"><QrCode size={20} aria-hidden className="text-amber-600" /> {live ? "QR de la chapita" : "QR de demostración"}</h3>
      <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <div className="size-48 shrink-0 rounded-2xl bg-white p-2 ring-1 ring-stone-200">
          {qr && /* eslint-disable-next-line @next/next/no-img-element -- data URL generado localmente */
            <img src={qr} alt={`Código QR ${live ? "" : "de demostración "}para la ficha de ${pet.name}`} className="size-full" />}
        </div>
        <div className="text-sm text-stone-600">
          <p>{live ? "Respaldo para teléfonos sin NFC. Abre la ficha pública de esta chapita; si la pausas o la repones, este QR deja de mostrar los datos." : "Respaldo para teléfonos sin NFC. Este QR apunta a la ficha local de demostración y no es válido para imprimir."}</p>
          <p className="mt-2 break-all font-mono text-xs text-stone-500">{url}</p>
          <a href={qr || undefined} download={`qr-${live ? "" : "demo-"}${pet.name.normalize("NFD").replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}.png`} aria-disabled={!qr}
            className={`mt-3 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[#1c1917] px-4 font-bold text-white ${focus}`}><Download size={18} aria-hidden /> Descargar PNG</a>
          {nfcUrl && <button type="button" onClick={() => void copyNfc()} title={nfcUrl}
            className={`ml-2 mt-3 inline-flex min-h-11 items-center gap-2 rounded-2xl bg-stone-100 px-4 font-bold text-[#1c1917] ${focus}`}><Copy size={18} aria-hidden /> Copiar enlace NFC</button>}
        </div>
      </div>
    </section> : <section className={card}><p className="text-sm text-stone-600">Vincula una chapita para generar su QR de respaldo.</p></section>}
    {url && qr && <section className={card}>
      <h3 className="flex items-center gap-2 text-lg font-bold"><IdCard size={20} aria-hidden className="text-amber-600" /> Carnet digital</h3>
      <p className="mt-1 text-sm text-stone-600">Identificación complementaria con el mismo QR de la chapita. No es un documento oficial.</p>
      <div className="mt-3"><PetDigitalCard name={pet.name} species={pet.species} breed={pet.breed} age={pet.age} photo={pet.photo} photoAlt={pet.photoAlt} code={pet.tag.code} qr={qr}
        downloadName={`carnet-${live ? "" : "demo-"}${pet.name.normalize("NFD").replace(/[^a-zA-Z0-9]/g, "").toLowerCase()}.png`} /></div>
    </section>}
  </>;
}

function StatsTab({ pet, live }: { pet: Pet; live: boolean }) {
  const max = Math.max(1, ...pet.reads7d);
  const days = live ? lastSevenDayLabels() : ["L", "M", "M", "J", "V", "S", "D"];
  const week = pet.reads7d.reduce((a, b) => a + b, 0);
  return <section className={card}>
    <h3 className="flex items-center gap-2 text-lg font-bold"><BarChart3 size={20} aria-hidden className="text-amber-600" /> Lecturas de la chapita</h3>
    <p className="text-sm text-stone-600">{live ? "Lecturas registradas por la chapita, sin datos personales de quien la escanea." : "Datos ficticios de ejemplo."}</p>
    <div className="mt-4 grid grid-cols-3 gap-2 text-center">
      {[["Últimos 7 días", week], ["Últimos 30 días", pet.reads30d], ["Lecturas totales", pet.readsTotal]].map(([l, v]) =>
        <div key={l} className="rounded-2xl bg-stone-50 p-3"><p className="text-2xl font-extrabold">{v}</p><p className="text-xs text-stone-500">{l}</p></div>)}
    </div>
    <figure className="mt-5">
      <figcaption className="sr-only">Lecturas por día en la última semana: {pet.reads7d.join(", ")}</figcaption>
      <div aria-hidden className="flex h-36 items-end gap-2">
        {pet.reads7d.map((n, i) => <div key={i} className="flex flex-1 flex-col items-center gap-1">
          <span className="text-xs font-semibold text-stone-600">{n}</span>
          <span className={`w-full rounded-t-lg ${i === 6 ? "bg-amber-500" : "bg-amber-200"}`} style={{ height: Math.max(4, (n / max) * 96) }} />
          <span className="text-xs text-stone-500">{days[i]}</span>
        </div>)}
      </div>
    </figure>
    <p className="mt-4 flex items-center gap-2 text-sm text-stone-700"><MapPin size={16} aria-hidden /> Última lectura: {pet.tag.lastRead}{!live && week > 0 && " · Providencia (aprox., ficticio)"}</p>
  </section>;
}
// Iniciales de los últimos 7 días terminando hoy (la serie del servidor sigue ese orden).
function lastSevenDayLabels() {
  return Array.from({ length: 7 }, (_, i) => "DLMMJVS"[new Date(Date.now() - (6 - i) * 86_400_000).getDay()]);
}

function LostDialog({ open, pet, busy, live, onClose, onConfirm }: { open: boolean; pet: Pet; busy: boolean; live: boolean; onClose: () => void; onConfirm: (place: string) => void | Promise<void> }) {
  const [place, setPlace] = useState("");
  return <Modal open={open} onClose={onClose} title={`¿Reportar a ${pet.name} como extraviado?`}>
    <form onSubmit={async e => { e.preventDefault(); await onConfirm(place.trim() || "Ubicación no indicada"); setPlace(""); }}>
      <p className="text-stone-700">Su ficha pública mostrará una alerta destacada y priorizará el botón «Avisar que lo encontré».</p>
      <label className="mt-4 block font-medium">Último lugar donde lo viste
        <input className={input} value={place} onChange={e => setPlace(e.target.value)} placeholder={live ? "Ej.: Plaza Ñuñoa" : "Ej.: Plaza ficticia, Ñuñoa"} /></label>
      <p className="mt-2 text-xs text-stone-500">{live ? "No se envían alertas ni notificaciones automáticas." : "En esta demostración no se envían alertas ni notificaciones."}</p>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button type="button" onClick={onClose} className={`min-h-12 rounded-2xl bg-white font-bold ${focus}`}>Cancelar</button>
        <button type="submit" disabled={busy} className={`min-h-12 rounded-2xl bg-red-600 font-bold text-white disabled:opacity-60 ${focus}`}>Activar alerta</button>
      </div>
    </form>
  </Modal>;
}

function AddDialog({ open, live, busy, onClose, onAdd }: { open: boolean; live?: Live; busy: boolean; onClose: () => void; onAdd: (p: PetDraft & { species: string }, codes?: TagCodes) => void | Promise<void> }) {
  const empty = { name: "", species: "Perro", breed: "", age: "" };
  const [f, setF] = useState(empty);
  const [codes, setCodes] = useState<TagCodes>({ publicCode: "", activationCode: "" });
  return <Modal open={open} onClose={onClose} title="Agregar mascota">
    <form className="grid gap-3" onSubmit={async e => {
      e.preventDefault();
      const withCodes = live && codes.publicCode.trim() && codes.activationCode.trim();
      await onAdd({ name: f.name.trim(), species: f.species, breed: f.breed.trim(), age: f.age.trim() }, withCodes ? codes : undefined);
      setF(empty); setCodes({ publicCode: "", activationCode: "" });
    }}>
      <label className="font-medium">Nombre<input className={input} value={f.name} onChange={e => setF({ ...f, name: e.target.value })} required /></label>
      <label className="font-medium">Especie
        <select className={input} value={f.species} onChange={e => setF({ ...f, species: e.target.value })}>
          {["Perro", "Gato", "Otro"].map(s => <option key={s}>{s}</option>)}
        </select></label>
      <div className="grid grid-cols-2 gap-3">
        <label className="font-medium">Raza<input className={input} value={f.breed} onChange={e => setF({ ...f, breed: e.target.value })} /></label>
        <label className="font-medium">Edad<input className={input} value={f.age} onChange={e => setF({ ...f, age: e.target.value })} placeholder="Ej.: 3 años" /></label>
      </div>
      {live ? <fieldset className="grid gap-2 rounded-2xl bg-white p-3">
        <legend className="px-1 text-sm font-semibold">Chapita nueva (opcional)</legend>
        <p className="text-xs text-stone-500">Cada chapita activada habilita una ficha. Si ya tienes cupo libre, puedes dejarlo en blanco.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm font-medium">Código público<input className={`${input} font-mono uppercase`} value={codes.publicCode} autoComplete="off" onChange={e => setCodes({ ...codes, publicCode: e.target.value })} /></label>
          <label className="text-sm font-medium">Código privado<input className={`${input} font-mono uppercase`} value={codes.activationCode} autoComplete="off" onChange={e => setCodes({ ...codes, activationCode: e.target.value })} /></label>
        </div>
      </fieldset> : <p className="text-xs text-stone-500">Podrás subir su foto y vincular una chapita después.</p>}
      <button type="submit" disabled={busy} className={`mt-1 ${primary}`}>Agregar</button>
    </form>
  </Modal>;
}

// Vista previa con el mismo componente que la ficha pública (D8), respetando visibilidad y contactos públicos.
function PublicPreview({ pet }: { pet: Pet }) {
  return <div className="mx-auto max-h-[70vh] w-full max-w-xs overflow-y-auto rounded-[2rem] border-8 border-[#1c1917] bg-[#f6f3ee]">
    <PetPublicCard as="div" sizes="320px" footerNote="Vista previa de la ficha pública." pet={{
      name: pet.name, species: pet.species, breed: pet.visibility.breed ? pet.breed : null, age: pet.visibility.age ? pet.age : null,
      photo: pet.photo, photoAlt: pet.photoAlt, traits: pet.visibility.traits ? pet.traits : [], approach: pet.visibility.approach ? pet.approach : [],
      lost: pet.lost, lostSince: pet.lost ? pet.lostSince : null, lostPlace: pet.lost ? pet.lostPlace : null,
      contacts: pet.contacts.filter(c => c.visible && !c.revoked).map(c => ({ id: c.id, name: c.name, relation: c.relation, phone: c.whatsapp || c.call ? c.phone : null, whatsapp: c.whatsapp, call: c.call })),
    }} />
  </div>;
}
