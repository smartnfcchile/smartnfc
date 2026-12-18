"use client";

// E1.4 — Registrar (autorizar) una clave de tarjetas de PRODUCCIÓN desde el registro público de su ceremonia, y revocarla.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { parseKeyRegistration } from "../../../../lib/production/card-key-registration";
import type { KeyView } from "../../../../lib/production/card-key-registry";
import { chileDateTime } from "../../../../lib/production/time";
import { authorizeCardKeyAction, previewKeyRegistrationAction, revokeCardKeyAction } from "../key-actions";
import { btnGhost, btnPrimary, card, field, label, stat, statKey } from "../ui";

type Preview = Extract<Awaited<ReturnType<typeof previewKeyRegistrationAction>>, { ok: true }>;

export default function ClavesClient({ keys, labAllowed }: { keys: KeyView[]; labAllowed: boolean }) {
  const active = keys.filter(k => k.status === "AUTHORIZED");
  return <div className="space-y-6">
    <section className={card}>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className={stat}><p className={statKey}>Claves de producción autorizadas</p><p className="mt-1 text-2xl font-black" data-testid="authorized-count">{active.length}</p></div>
        <div className={stat}><p className={statKey}>Tarjetas de laboratorio</p><p className="mt-1 text-sm font-bold">{active.length ? "Rechazadas: hay una clave de producción autorizada" : labAllowed ? "Aceptadas (entorno de laboratorio)" : "Rechazadas en este entorno"}</p></div>
        <div className={stat}><p className={statKey}>Claves revocadas</p><p className="mt-1 text-2xl font-black">{keys.length - active.length}</p></div>
      </div>
      {active.length > 1 && <p className="mt-3 rounded-xl bg-amber-50 p-3 text-sm font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-200">Hay más de una clave autorizada. Se recomienda una sola vigente: revoca la anterior cuando termine la rotación.</p>}
    </section>
    <Register />
    <section className={card}>
      <h2 className="text-lg font-black">Claves registradas</h2>
      {!keys.length && <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">Todavía no hay claves de producción registradas.</p>}
      <ul className="mt-3 space-y-3">{keys.map(k => <KeyItem key={k.id} k={k} />)}</ul>
    </section>
  </div>;
}

function Register() {
  const router = useRouter();
  const [text, setText] = useState<string | null>(null); const [name, setName] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null); const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null); const [busy, setBusy] = useState(false);
  async function onFile(f: File | undefined) {
    setPreview(null); setMsg(null); setConfirm(""); setText(null); setName("");
    if (!f) return;
    if (f.size > 16_384) { setMsg({ ok: false, text: "Archivo demasiado grande: no es un registro público de clave." }); return; }
    const t = await f.text(); setName(f.name);
    // Se valida aquí, en el navegador: un respaldo o cualquier archivo que no sea un registro público NO se envía al servidor.
    const local = parseKeyRegistration(t);
    if (!local.ok) { setMsg({ ok: false, text: `${local.error} No se envió nada a SmartNFC.` }); return; }
    setText(t);
    setBusy(true); const r = await previewKeyRegistrationAction(t); setBusy(false);
    if (r.ok) setPreview(r); else setMsg({ ok: false, text: r.error });
  }
  async function authorize() {
    if (!text || !preview) return;
    setBusy(true); const r = await authorizeCardKeyAction(text, confirm); setBusy(false);
    if (r.ok) { setMsg({ ok: true, text: r.alreadyAuthorized ? `La clave ${r.keyId} ya estaba autorizada con este registro (sin cambios).` : `Clave ${r.keyId} AUTORIZADA.` }); setPreview(null); setText(null); setConfirm(""); router.refresh(); }
    else setMsg({ ok: false, text: r.error });
  }
  return <section className={card}>
    <h2 className="text-lg font-black">Autorizar una clave de producción</h2>
    <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">Sube <b>solo</b> el archivo «REGISTRO-PUBLICO-CLAVE-TARJETAS-…json» que entrega la herramienta de ceremonia después de verificar los dos respaldos. Nunca subas un respaldo ni la clave.</p>
    <label className={`${label} mt-3`}>Registro público de la ceremonia (.json)
      <input type="file" accept=".json,application/json" className={field} data-testid="registration-file" onChange={e => void onFile(e.target.files?.[0])} /></label>
    {name && <p className="mt-1 text-xs text-slate-500">Archivo: {name}</p>}
    {preview && <div className="mt-3 space-y-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
      <p><b>Huella de la clave (keyId):</b> <span className="font-mono">{preview.keyId}</span></p>
      <p><b>Nombre:</b> {preview.label} · <b>Creada:</b> {chileDateTime(preview.keyCreatedAt)}</p>
      <p><b>Responsable:</b> {preview.responsible}{preview.witness ? ` · Testigo: ${preview.witness}` : ""}</p>
      <p><b>Respaldos verificados:</b></p>
      <ul className="ml-4 list-disc text-xs">{preview.backups.map(b => <li key={b.number}>N.º {b.number}: <span className="break-all font-mono">{b.fileSha256}</span> · verificado {chileDateTime(b.verifiedAt)}</li>)}</ul>
      <p className="text-xs text-slate-500">Herramienta {preview.toolVersion} · compilación <span className="font-mono">{preview.buildSha256.slice(0, 12)}</span> · huella del registro <span className="font-mono">{preview.sha256.slice(0, 12)}</span></p>
      {preview.existing === "REVOKED" && <p className="font-bold text-red-700">Esta clave fue revocada: no se puede volver a autorizar.</p>}
      {preview.existing === "AUTHORIZED" && <p className="font-bold text-emerald-700">Esta clave ya está autorizada.</p>}
      <label className={`${label} mt-2`}>Para autorizar, escribe la huella de la clave (keyId) exacta
        <input className={`${field} font-mono`} value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} data-testid="confirm-keyid" /></label>
      <button className={`${btnPrimary} w-full`} disabled={busy || confirm.trim().toLowerCase() !== preview.keyId || preview.existing === "REVOKED"} onClick={() => void authorize()}>Autorizar clave de producción</button>
    </div>}
    {msg && <p className={`mt-2 text-sm font-bold ${msg.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}`} role="status">{msg.text}</p>}
  </section>;
}

function KeyItem({ k }: { k: KeyView }) {
  const router = useRouter();
  const [open, setOpen] = useState(false); const [confirm, setConfirm] = useState(""); const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function revoke() {
    setBusy(true); const r = await revokeCardKeyAction(k.keyId, confirm, reason); setBusy(false);
    if (r.ok) { setOpen(false); router.refresh(); } else setMsg(r.error);
  }
  return <li className="rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p><span className="font-mono font-black">{k.keyId}</span> · {k.label}</p>
      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${k.status === "AUTHORIZED" ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300"}`}>{k.status === "AUTHORIZED" ? "AUTORIZADA" : "REVOCADA"}</span>
    </div>
    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Autorizada {chileDateTime(k.authorizedAt)} · ceremonia: {k.ceremonyResponsible}{k.ceremonyWitness ? ` (testigo ${k.ceremonyWitness})` : ""} · manifiestos importados: {k.imports}</p>
    <p className="mt-1 break-all text-[11px] text-slate-500">Respaldos: <span className="font-mono">{k.backup1Sha256.slice(0, 16)}…</span> · <span className="font-mono">{k.backup2Sha256.slice(0, 16)}…</span></p>
    {k.status === "REVOKED" && <p className="mt-1 text-xs font-bold text-red-700 dark:text-red-400">Revocada {k.revokedAt ? chileDateTime(k.revokedAt) : ""}: {k.revokeReason}</p>}
    {k.status === "AUTHORIZED" && !open && <button className={`${btnGhost} mt-2`} onClick={() => setOpen(true)}>Revocar…</button>}
    {open && <div className="mt-2 space-y-2 rounded-xl bg-red-50 p-3 dark:bg-red-950">
      <p className="text-xs font-bold text-red-900 dark:text-red-200">Revocar es irreversible: SmartNFC dejará de aceptar manifiestos de tarjetas de esta clave. Las tarjetas ya importadas se conservan.</p>
      <label className={label}>Motivo (obligatorio)<textarea className={field} maxLength={300} value={reason} onChange={e => setReason(e.target.value)} /></label>
      <label className={label}>Escribe la huella de la clave (keyId)<input className={`${field} font-mono`} value={confirm} onChange={e => setConfirm(e.target.value)} autoComplete="off" spellCheck={false} /></label>
      <div className="flex gap-2"><button className={btnPrimary} disabled={busy || confirm.trim().toLowerCase() !== k.keyId || reason.trim().length < 10} onClick={() => void revoke()}>Revocar clave</button>
        <button className={btnGhost} onClick={() => { setOpen(false); setMsg(null); }}>Cancelar</button></div>
      {msg && <p className="text-sm font-bold text-red-700">{msg}</p>}
    </div>}
  </li>;
}
