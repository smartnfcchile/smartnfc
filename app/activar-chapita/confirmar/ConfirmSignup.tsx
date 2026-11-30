"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { Check, MailCheck } from "lucide-react";
import { confirmSignup } from "../actions";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const primary = `min-h-12 w-full rounded-2xl bg-amber-600 font-bold text-white disabled:opacity-60 ${focus}`;

export default function ConfirmSignup() {
  const [token, setToken] = useState<string | null>(null);
  const [state, setState] = useState<{ kind: "idle" | "busy" | "error" | "done"; text?: string }>({ kind: "idle" });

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

  const confirm = async () => {
    setState({ kind: "busy" });
    try {
      const r = await confirmSignup(token ?? "");
      setState(r.ok ? { kind: "done", text: r.petName } : { kind: "error", text: r.error });
    } catch { setState({ kind: "error", text: "No se pudo confirmar. Intenta nuevamente." }); }
  };

  return <main className="min-h-screen bg-[#f6f3ee] px-4 pb-12 pt-6 text-[#1c1917]">
    <div className="mx-auto max-w-md">
      <div className="flex w-fit items-center gap-2 rounded-full bg-white py-1.5 pl-1.5 pr-3 text-xs font-bold shadow-sm">
        <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="rounded-full" />
        SmartNFC <span className="text-amber-700">Pet</span>
      </div>
      <section className="mt-6 rounded-3xl bg-white p-6 text-center shadow-sm" aria-live="polite">
        {state.kind === "done" ? <>
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-emerald-100 text-emerald-700"><Check size={30} aria-hidden /></span>
          <h1 className="mt-4 text-2xl font-extrabold">¡Cuenta creada y chapita activada!</h1>
          <p className="mt-2 text-stone-600">{state.text ? `${state.text} ya tiene su ficha SmartNFC Pet.` : "Tu mascota ya tiene su ficha SmartNFC Pet."} Ingresa con tu correo y contraseña para completarla.</p>
          <button type="button" onClick={() => window.location.replace("/login")} className={`mt-5 ${primary}`}>Ir a iniciar sesión</button>
        </> : <>
          <span className="mx-auto grid size-14 place-items-center rounded-full bg-amber-100 text-amber-700"><MailCheck size={30} aria-hidden /></span>
          <h1 className="mt-4 text-2xl font-extrabold">Confirma tu correo</h1>
          <p className="mt-2 text-stone-600">Al confirmar se crea tu cuenta y se activa la chapita, si sigue disponible.</p>
          {state.kind === "error" && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">{state.text}</p>}
          <button type="button" disabled={!token || state.kind === "busy"} onClick={() => void confirm()} className={`mt-5 ${primary}`}>
            {state.kind === "busy" ? "Confirmando…" : "Confirmar correo y activar"}
          </button>
          {token === "" && <p className="mt-3 text-sm text-stone-600">Este enlace está incompleto. Ábrelo desde el correo recibido.</p>}
        </>}
      </section>
    </div>
  </main>;
}
