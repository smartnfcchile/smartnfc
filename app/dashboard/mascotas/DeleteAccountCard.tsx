"use client";

import { useState } from "react";
import { signOut } from "next-auth/react";
import { Trash2 } from "lucide-react";
import { deleteMyPetAccount } from "./actions";

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600";
const input = "mt-1 w-full rounded-xl border border-stone-300 bg-white px-3 py-2.5 text-base outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-200";

// Eliminación de la cuenta personal SmartNFC Pet. Exige la contraseña actual y escribir ELIMINAR.
export default function DeleteAccountCard() {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ password: "", confirmation: "", understood: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true); setError("");
    try {
      const r = await deleteMyPetAccount(form.password, form.confirmation);
      if (!r.ok) { setError(r.error); setForm(f => ({ ...f, password: "" })); return; }
      await signOut({ redirect: false });
      window.location.replace("/login");
    } catch { setError("No se pudo eliminar la cuenta. Intenta nuevamente."); }
    finally { setBusy(false); }
  };

  return <section className="mx-4 mb-8 mt-2 rounded-3xl border border-red-100 bg-white p-5 shadow-sm sm:mx-0" aria-labelledby="eliminar-cuenta">
    <h2 id="eliminar-cuenta" className="flex items-center gap-2 text-lg font-bold"><Trash2 size={20} aria-hidden className="text-red-700" /> Eliminar mi cuenta</h2>
    <p className="mt-1 text-sm text-stone-600">Borra tus mascotas, fotos, contactos y lecturas. Tus chapitas quedan retiradas de forma permanente y sus fichas dejan de mostrarse. No se puede deshacer.</p>
    {!open ? <button type="button" onClick={() => setOpen(true)} className={`mt-3 min-h-11 rounded-2xl bg-red-50 px-4 font-bold text-red-800 ${focus}`}>Quiero eliminar mi cuenta</button>
      : <form className="mt-4 grid gap-3" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <label className="font-medium">Contraseña actual<input className={input} type="password" autoComplete="current-password" value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} required /></label>
        <label className="font-medium">Escribe ELIMINAR para confirmar<input className={`${input} uppercase`} value={form.confirmation} onChange={e => setForm({ ...form, confirmation: e.target.value })} autoComplete="off" required /></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 size-5 accent-red-700" checked={form.understood} onChange={e => setForm({ ...form, understood: e.target.checked })} required />
          <span>Entiendo que mis chapitas no podrán volver a activarse y que la eliminación es definitiva.</span></label>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-semibold text-red-800">{error}</p>}
        <div className="grid grid-cols-2 gap-3">
          <button type="button" onClick={() => { setOpen(false); setError(""); setForm({ password: "", confirmation: "", understood: false }); }} className={`min-h-12 rounded-2xl bg-stone-100 font-bold ${focus}`}>Cancelar</button>
          <button type="submit" disabled={busy || !form.understood || form.confirmation.trim().toUpperCase() !== "ELIMINAR"}
            className={`min-h-12 rounded-2xl bg-red-700 font-bold text-white disabled:opacity-50 ${focus}`}>{busy ? "Eliminando…" : "Eliminar cuenta"}</button>
        </div>
      </form>}
  </section>;
}
