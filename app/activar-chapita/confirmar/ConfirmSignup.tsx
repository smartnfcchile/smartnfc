"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Check, MailCheck, PawPrint, ShieldX } from "lucide-react";
import { confirmSignup, inspectSignup, rejectSignup, type SignupPreview } from "../actions";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const primary = `min-h-12 w-full rounded-2xl bg-amber-600 font-bold text-white disabled:opacity-60 ${focus}`;
const secondary = `min-h-12 w-full rounded-2xl bg-stone-100 font-bold text-stone-800 disabled:opacity-60 ${focus}`;
const input = "mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-base outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-200";

type State = { kind: "loading" | "ready" | "busy" | "invalid" | "done" | "rejected"; text?: string };

// Confirmación del registro: muestra qué chapita y mascota se registran; solo el destinatario define la contraseña,
// acepta las condiciones y confirma, o anula la solicitud con «No fui yo». Nada se consume al abrir el enlace.
export default function ConfirmSignup() {
  const [token, setToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<SignupPreview | null>(null);
  const [form, setForm] = useState({ password: "", confirm: "", accepted: false });
  const [error, setError] = useState("");
  const [state, setState] = useState<State>({ kind: "loading" });

  // Lee el token del fragmento una sola vez (la ref sobrevive al doble efecto del modo estricto) y lo quita de la
  // barra de direcciones y del historial.
  const read = useRef<string | null>(null);
  useEffect(() => {
    if (read.current === null) {
      read.current = new URLSearchParams(window.location.hash.slice(1)).get("t") ?? "";
      if (window.location.hash) history.replaceState(null, "", window.location.pathname);
    }
    const t = read.current;
    queueMicrotask(() => setToken(t));
  }, []);

  useEffect(() => {
    if (token === null) return;
    if (!token) { queueMicrotask(() => setState({ kind: "invalid", text: "Este enlace está incompleto. Ábrelo desde el correo recibido." })); return; }
    let live = true;
    inspectSignup(token).then(r => {
      if (!live) return;
      if (r.ok) { setPreview(r.preview); setState({ kind: "ready" }); } else setState({ kind: "invalid", text: r.error });
    }).catch(() => live && setState({ kind: "invalid", text: "No se pudo abrir el enlace. Intenta nuevamente." }));
    return () => { live = false; };
  }, [token]);

  const confirm = async () => {
    if (form.password !== form.confirm) { setError("Las contraseñas no coinciden."); return; }
    setState({ kind: "busy" }); setError("");
    try {
      const r = await confirmSignup(token ?? "", form.password, form.accepted);
      if (r.ok) { setForm({ password: "", confirm: "", accepted: false }); setState({ kind: "done", text: r.petName }); }
      else { setError(r.error); setState({ kind: "ready" }); }
    } catch { setError("No se pudo confirmar. Intenta nuevamente."); setState({ kind: "ready" }); }
  };
  const reject = async () => {
    setState({ kind: "busy" }); setError("");
    try {
      const r = await rejectSignup(token ?? "");
      if (r.ok) { setForm({ password: "", confirm: "", accepted: false }); setState({ kind: "rejected" }); }
      else { setError(r.error); setState({ kind: "ready" }); }
    } catch { setError("No se pudo anular la solicitud. Intenta nuevamente."); setState({ kind: "ready" }); }
  };
  const busy = state.kind === "busy";

  return <main className="min-h-screen bg-[#f6f3ee] px-4 pb-12 pt-6 text-[#1c1917]">
    <div className="mx-auto max-w-md">
      <div className="flex w-fit items-center gap-2 rounded-full bg-white py-1.5 pl-1.5 pr-3 text-xs font-bold shadow-sm">
        <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="rounded-full" />
        SmartNFC <span className="text-amber-700">Pet</span>
      </div>
      <section className="mt-6 rounded-3xl bg-white p-6 shadow-sm" aria-live="polite">
        {state.kind === "done" ? <div className="text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check size={30} aria-hidden /></span>
          <h1 className="mt-4 text-2xl font-extrabold">¡Cuenta creada y chapita activada!</h1>
          <p className="mt-2 text-stone-600">{state.text ? `${state.text} ya tiene su ficha SmartNFC Pet.` : "Tu mascota ya tiene su ficha SmartNFC Pet."} Ingresa con tu correo y la contraseña que acabas de definir.</p>
          <button type="button" onClick={() => window.location.replace("/login")} className={`mt-5 ${primary}`}>Ir a iniciar sesión</button>
        </div> : state.kind === "rejected" ? <div className="text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-stone-100 text-stone-700"><ShieldX size={30} aria-hidden /></span>
          <h1 className="mt-4 text-2xl font-extrabold">Solicitud anulada</h1>
          <p className="mt-2 text-stone-600">No se creó ninguna cuenta con tu correo y la chapita no se activó. Puedes cerrar esta página.</p>
        </div> : state.kind === "loading" ? <p className="text-center text-stone-600">Revisando el enlace…</p>
        : state.kind === "invalid" ? <div className="text-center">
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-amber-100 text-amber-700"><MailCheck size={30} aria-hidden /></span>
          <h1 className="mt-4 text-2xl font-extrabold">Confirma tu correo</h1>
          <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">{state.text}</p>
        </div> : preview && <>
          <div className="text-center">
            <span className="mx-auto grid size-14 place-items-center rounded-full bg-amber-100 text-amber-700"><MailCheck size={30} aria-hidden /></span>
            <h1 className="mt-4 text-2xl font-extrabold">Confirma tu correo</h1>
            <p className="mt-2 text-stone-600">Alguien pidió crear una cuenta SmartNFC Pet con <b className="break-all">{preview.email}</b>. Revisa los datos antes de continuar.</p>
          </div>
          <dl className="mt-4 grid gap-2 rounded-2xl bg-[#f6f3ee] p-4 text-sm">
            <div className="flex items-center gap-2 font-bold"><PawPrint size={18} aria-hidden className="text-amber-700" /> {preview.petName}{preview.species && <span className="font-normal text-stone-600">· {preview.species}{preview.breed ? ` · ${preview.breed}` : ""}</span>}</div>
            <div className="flex justify-between gap-3"><dt className="text-stone-600">Chapita</dt><dd className="font-mono font-semibold">{preview.publicCode}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-stone-600">Nombre indicado</dt><dd className="font-semibold">{preview.tutorName}</dd></div>
          </dl>
          <form method="post" className="mt-4 grid gap-3" onSubmit={e => { e.preventDefault(); void confirm(); }}>
            <label className="font-medium">Crea tu contraseña<input className={input} type="password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} autoComplete="new-password" minLength={12} maxLength={128} required /></label>
            <label className="font-medium">Repite la contraseña<input className={input} type="password" value={form.confirm} onChange={e => setForm({ ...form, confirm: e.target.value })} autoComplete="new-password" required /></label>
            <p className="text-xs text-stone-500">Mínimo 12 caracteres con mayúscula, minúscula, número y símbolo. Solo tú defines la contraseña: quien inició la solicitud no la conoce.</p>
            <label className="flex items-start gap-2 text-sm text-stone-700">
              <input type="checkbox" className="mt-1 size-4 accent-amber-600" checked={form.accepted} onChange={e => setForm({ ...form, accepted: e.target.checked })} required />
              <span>Acepto las <Link href="/activar-chapita/condiciones" target="_blank" className="font-semibold underline">condiciones de uso</Link> y la <Link href="/activar-chapita/privacidad" target="_blank" className="font-semibold underline">política de privacidad</Link> (textos provisionales de laboratorio).</span>
            </label>
            {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">{error}</p>}
            <button type="submit" disabled={busy || !form.accepted} className={primary}>{busy ? "Procesando…" : "Crear cuenta y activar chapita"}</button>
          </form>
          <div className="mt-5 border-t border-stone-200 pt-4">
            <p className="text-sm text-stone-600">¿No pediste esto? Anula la solicitud: no se creará ninguna cuenta con tu correo.</p>
            <button type="button" disabled={busy} onClick={() => void reject()} className={`mt-3 ${secondary}`}>No fui yo</button>
          </div>
        </>}
      </section>
    </div>
  </main>;
}
