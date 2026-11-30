"use client";

import { useState, type ReactNode } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { signIn, signOut } from "next-auth/react";
import Link from "next/link";
import { Check, KeyRound, MailCheck, Nfc, PawPrint, UserRound } from "lucide-react";
import { PANEL_TAB_KEY } from "../../lib/panel-tab";
import { activateForCurrentUser, checkCodes, requestSignup, type ActivationCodes, type NewPetInput } from "./actions";

export type ActivationContext =
  | { kind: "anonymous" }
  | { kind: "not-personal" }
  | { kind: "tutor"; name: string; pets: { id: string; name: string; photo: string | null; linkable: boolean }[] };
type Step = "codes" | "account" | "pet" | "check" | "done";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const input = "mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-base outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-200";
const primary = `min-h-12 w-full rounded-2xl bg-amber-600 font-bold text-white disabled:opacity-60 ${focus}`;
const secondary = `min-h-12 w-full rounded-2xl bg-stone-100 font-bold disabled:opacity-60 ${focus}`;
const emptyCodes: ActivationCodes = { publicCode: "", activationCode: "" };
const emptyPet: NewPetInput = { name: "", species: "Perro", breed: "", age: "" };

// Inicio de sesión con el proveedor existente, replicando el vínculo de pestaña del formulario de login.
async function login(email: string, password: string) {
  const tabLoginAttempt = crypto.randomUUID();
  const res = await signIn("credentials", { email, password, tabLoginAttempt, redirect: false });
  if (!res?.ok || res.error) return false;
  try { sessionStorage.setItem(PANEL_TAB_KEY, "login:" + tabLoginAttempt); localStorage.setItem("smartnfc:session-change", crypto.randomUUID()); } catch {}
  return true;
}

// Los formularios usan method="post" y campos sin `name`: aun sin JavaScript, los códigos nunca viajan en la URL.
export default function ActivationWizard({ context, signupEnabled }: { context: ActivationContext; signupEnabled: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("codes");
  const [codes, setCodes] = useState(emptyCodes);
  const [mode, setMode] = useState<"signup" | "login">(signupEnabled ? "signup" : "login");
  const [account, setAccount] = useState({ name: "", email: "", password: "", confirm: "" });
  const [pet, setPet] = useState(emptyPet);
  const [target, setTarget] = useState<string>("new");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [petName, setPetName] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [notice, setNotice] = useState("");

  const guard = async (fn: () => Promise<void>) => { setBusy(true); setError(""); try { await fn(); } catch { setError("No se pudo completar la acción. Intenta nuevamente."); } finally { setBusy(false); } };
  const afterCodes = () => setStep(context.kind === "anonymous" ? "account" : "pet");
  const finish = (name: string) => { setPetName(name); setCodes(emptyCodes); setStep("done"); };
  const signupMode = context.kind === "anonymous" && mode === "signup";
  const steps: [Step, string][] = [["codes", "Chapita"], ["account", "Cuenta"], ["pet", "Mascota"]];

  return <main className="min-h-screen bg-[#f6f3ee] px-4 pb-12 pt-6 text-[#1c1917]">
    <div className="mx-auto max-w-md">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 rounded-full bg-white py-1.5 pl-1.5 pr-3 text-xs font-bold shadow-sm">
          <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="rounded-full" />
          SmartNFC <span className="text-amber-700">Pet</span>
        </div>
        {signupEnabled && <span className="rounded-full bg-stone-200 px-2.5 py-1 text-[11px] font-bold uppercase tracking-[.12em] text-stone-600">Laboratorio</span>}
      </div>
      <h1 className="mt-6 text-3xl font-extrabold tracking-tight">Activa tu chapita</h1>
      <p className="mt-1 text-stone-600">Crea la ficha de tu mascota en pocos pasos.</p>

      {step !== "done" && step !== "check" && <ol className="mt-5 grid grid-cols-3 gap-2" aria-label="Pasos de la activación">
        {steps.filter(([s]) => s !== "account" || context.kind === "anonymous").map(([s, label], i, all) => {
          const current = all.findIndex(([x]) => x === step);
          return <li key={s} aria-current={s === step ? "step" : undefined}
            className={`rounded-full px-3 py-1.5 text-center text-xs font-bold ${i < current ? "bg-emerald-100 text-emerald-800" : s === step ? "bg-amber-600 text-white" : "bg-stone-200 text-stone-600"}`}>
            {i + 1}. {label}
          </li>;
        })}
      </ol>}

      {error && <p role="alert" className="mt-4 rounded-2xl bg-red-50 p-3 text-sm font-medium text-red-800 ring-1 ring-red-200">{error}</p>}

      {step === "codes" && <Card icon={<Nfc aria-hidden className="text-amber-600" />} title="Códigos de la chapita">
        <form method="post" className="grid gap-4" onSubmit={e => { e.preventDefault(); void guard(async () => {
          const r = await checkCodes(codes);
          if (r.ok) afterCodes(); else setError(r.error);
        }); }}>
          <p className="text-sm text-stone-600">Están en la tarjeta incluida en el empaque. El código privado solo sirve una vez y no debes compartirlo.</p>
          <label className="font-medium">Código público
            <input className={`${input} font-mono uppercase tracking-wider`} value={codes.publicCode} onChange={e => setCodes({ ...codes, publicCode: e.target.value })}
              autoComplete="off" autoCapitalize="characters" spellCheck={false} required /></label>
          <label className="font-medium">Código privado de activación
            <input className={`${input} font-mono uppercase tracking-wider`} type="password" value={codes.activationCode} onChange={e => setCodes({ ...codes, activationCode: e.target.value })}
              autoComplete="off" autoCapitalize="characters" spellCheck={false} required /></label>
          <button type="submit" disabled={busy} className={primary}>{busy ? "Verificando…" : "Continuar"}</button>
        </form>
      </Card>}

      {step === "account" && context.kind === "anonymous" && <Card icon={<UserRound aria-hidden className="text-amber-600" />} title="Tu cuenta personal">
        {signupEnabled && <div role="tablist" aria-label="Tipo de acceso" className="mb-4 grid grid-cols-2 gap-1 rounded-full bg-stone-200 p-1">
          {([["signup", "Crear cuenta"], ["login", "Ya tengo cuenta"]] as const).map(([m, label]) =>
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => { setMode(m); setError(""); }}
              className={`min-h-10 rounded-full text-sm font-semibold ${mode === m ? "bg-white shadow" : "text-stone-700"} ${focus}`}>{label}</button>)}
        </div>}
        {mode === "signup" ? <form method="post" className="grid gap-3" onSubmit={e => {
          e.preventDefault();
          if (account.password !== account.confirm) { setError("Las contraseñas no coinciden."); return; }
          setError(""); setStep("pet");
        }}>
          <label className="font-medium">Nombre<input className={input} value={account.name} onChange={e => setAccount({ ...account, name: e.target.value })} autoComplete="name" required maxLength={60} /></label>
          <label className="font-medium">Correo<input className={input} type="email" value={account.email} onChange={e => setAccount({ ...account, email: e.target.value })} autoComplete="email" placeholder="nombre@ejemplo.test" required /></label>
          <label className="font-medium">Contraseña<input className={input} type="password" value={account.password} onChange={e => setAccount({ ...account, password: e.target.value })} autoComplete="new-password" minLength={12} maxLength={128} required /></label>
          <label className="font-medium">Repite la contraseña<input className={input} type="password" value={account.confirm} onChange={e => setAccount({ ...account, confirm: e.target.value })} autoComplete="new-password" required /></label>
          <p className="text-xs text-stone-500">Mínimo 12 caracteres con mayúscula, minúscula, número y símbolo. En el laboratorio solo se aceptan correos ficticios terminados en <b>.test</b>; los correos quedan en un buzón simulado y no se envían.</p>
          <label className="flex items-start gap-2 text-sm text-stone-700">
            <input type="checkbox" className="mt-1 size-4 accent-amber-600" checked={accepted} onChange={e => setAccepted(e.target.checked)} required />
            <span>Acepto las <Link href="/activar-chapita/condiciones" target="_blank" className="font-semibold underline">condiciones de uso</Link> y la <Link href="/activar-chapita/privacidad" target="_blank" className="font-semibold underline">política de privacidad</Link> (textos provisionales de laboratorio).</span>
          </label>
          <button type="submit" className={primary}>Continuar</button>
        </form> : <form method="post" className="grid gap-3" onSubmit={e => { e.preventDefault(); void guard(async () => {
          if (!(await login(account.email, account.password))) { setError("Credenciales incorrectas. Revisa tu correo y contraseña."); return; }
          setAccount(a => ({ ...a, password: "", confirm: "" })); setStep("pet"); router.refresh();
        }); }}>
          <label className="font-medium">Correo<input className={input} type="email" value={account.email} onChange={e => setAccount({ ...account, email: e.target.value })} autoComplete="email" required /></label>
          <label className="font-medium">Contraseña<input className={input} type="password" value={account.password} onChange={e => setAccount({ ...account, password: e.target.value })} autoComplete="current-password" required /></label>
          <button type="submit" disabled={busy} className={primary}>{busy ? "Ingresando…" : "Ingresar y continuar"}</button>
        </form>}
      </Card>}

      {step === "pet" && context.kind === "anonymous" && mode === "login" && <p role="status" className="mt-5 text-center text-stone-600">Cargando tu cuenta…</p>}

      {step === "pet" && context.kind === "not-personal" && <Card icon={<KeyRound aria-hidden className="text-amber-600" />} title="Se necesita una cuenta personal">
        <p className="text-stone-700">Tu sesión corresponde a una cuenta empresarial de SmartNFC. Las chapitas SmartNFC Pet se activan en una cuenta personal independiente.</p>
        <p className="mt-2 text-sm text-stone-500">Tu cuenta empresarial no se modifica. Cierra sesión para crear o usar una cuenta personal.</p>
        <button type="button" disabled={busy} className={`mt-4 ${secondary}`} onClick={() => void guard(async () => { await signOut({ redirect: false }); setStep("account"); router.refresh(); })}>Cerrar sesión y continuar</button>
      </Card>}

      {step === "pet" && (signupMode || context.kind === "tutor") && <Card icon={<PawPrint aria-hidden className="text-amber-600" />} title="¿A qué mascota pertenece?">
        <form method="post" className="grid gap-3" onSubmit={e => { e.preventDefault(); void guard(async () => {
          if (signupMode) {
            const r = await requestSignup(codes, account, pet, accepted);
            if (!r.ok) { setError(r.error); return; }
            setNotice(r.message); setCodes(emptyCodes); setAccount(a => ({ ...a, password: "", confirm: "" })); setStep("check");
            return;
          }
          const r = await activateForCurrentUser(codes, target === "new" ? { newPet: pet } : { petId: target });
          if (r.ok) finish(r.petName); else setError(r.error);
        }); }}>
          {context.kind === "tutor" && <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm text-stone-600">Hola{context.name ? `, ${context.name.split(" ")[0]}` : ""}. Elige una opción:</legend>
            {context.pets.filter(p => p.linkable).map(p => <Choice key={p.id} checked={target === p.id} onChange={() => setTarget(p.id)} label={`Vincular a ${p.name}`} hint="Mascota sin chapita activa" photo={p.photo} />)}
            <Choice checked={target === "new"} onChange={() => setTarget("new")} label="Registrar una mascota nueva" hint="La chapita habilita una ficha adicional" />
          </fieldset>}
          {target === "new" || signupMode ? <div className="grid gap-3">
            <label className="font-medium">Nombre de la mascota<input className={input} value={pet.name} onChange={e => setPet({ ...pet, name: e.target.value })} required maxLength={60} /></label>
            <label className="font-medium">Especie
              <select className={input} value={pet.species} onChange={e => setPet({ ...pet, species: e.target.value })}>
                {["Perro", "Gato", "Otro"].map(s => <option key={s}>{s}</option>)}
              </select></label>
            <div className="grid grid-cols-2 gap-3">
              <label className="font-medium">Raza<input className={input} value={pet.breed} onChange={e => setPet({ ...pet, breed: e.target.value })} maxLength={60} /></label>
              <label className="font-medium">Edad<input className={input} value={pet.age} onChange={e => setPet({ ...pet, age: e.target.value })} placeholder="Ej.: 3 años" maxLength={30} /></label>
            </div>
          </div> : null}
          <button type="submit" disabled={busy} className={`mt-1 ${primary}`}>{busy ? "Activando…" : "Activar chapita"}</button>
          {signupMode && <button type="button" onClick={() => setStep("account")} className={`min-h-11 text-sm font-semibold underline ${focus}`}>Volver a mis datos</button>}
        </form>
      </Card>}

      {step === "check" && <section className="mt-6 rounded-3xl bg-white p-6 text-center shadow-sm" aria-live="polite">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-amber-100 text-amber-700"><MailCheck size={30} aria-hidden /></span>
        <h2 className="mt-4 text-2xl font-extrabold">Revisa tu correo</h2>
        <p role="status" className="mt-2 text-stone-600">{notice}</p>
        <p className="mt-2 text-xs text-stone-500">El enlace vence en 30 minutos y solo funciona una vez. La chapita no queda reservada: se activa al confirmar el correo.</p>
        {signupEnabled && <p className="mt-2 text-xs text-stone-500">Laboratorio: el correo queda en el buzón simulado; no se envía ningún mensaje real.</p>}
      </section>}

      {step === "done" && <section className="mt-6 rounded-3xl bg-white p-6 text-center shadow-sm">
        <span className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check size={30} aria-hidden /></span>
        <h2 className="mt-4 text-2xl font-extrabold">¡Chapita activada!</h2>
        <p className="mt-2 text-stone-600">{petName ? `${petName} ya tiene su ficha SmartNFC Pet.` : "Tu mascota ya tiene su ficha SmartNFC Pet."} Completa su foto, contactos y recomendaciones desde tu panel.</p>
        <p className="mt-2 text-xs text-stone-500">El código privado quedó invalidado y no puede volver a usarse.</p>
        <button type="button" onClick={() => window.location.replace(error ? "/login" : "/dashboard/mascotas")} className={`mt-5 ${primary}`}>{error ? "Ir a iniciar sesión" : "Ir a mi panel"}</button>
      </section>}

      <p className="mt-8 text-center text-xs text-stone-500">SmartNFC Pet · Identificación inteligente para mascotas</p>
    </div>
  </main>;
}

function Card({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <section className="mt-5 rounded-3xl bg-white p-5 shadow-sm">
    <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">{icon} {title}</h2>
    {children}
  </section>;
}

function Choice({ checked, onChange, label, hint, photo }: { checked: boolean; onChange: () => void; label: string; hint: string; photo?: string | null }) {
  return <label className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-2xl p-3 ring-2 ${checked ? "bg-amber-50 ring-amber-500" : "bg-stone-50 ring-transparent"} has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-blue-600`}>
    <input type="radio" name="destino-chapita" className="sr-only" checked={checked} onChange={onChange} />
    {photo !== undefined && <span className="relative size-10 shrink-0 overflow-hidden rounded-xl bg-amber-100">{photo && <Image src={photo} alt="" fill sizes="40px" className="object-cover" />}</span>}
    <span><span className="block font-semibold">{label}</span><span className="block text-sm text-stone-500">{hint}</span></span>
  </label>;
}
