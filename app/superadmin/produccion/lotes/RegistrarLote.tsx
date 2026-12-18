"use client";

// Registro de un lote desde su manifiesto aprobado. El manifiesto es público (sin códigos privados); la huella aprobada
// se ingresa aparte y es obligatoria. El archivo de códigos privados se rechaza en el navegador sin enviarse.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { PRIVATE_FILE_ERROR, looksPrivate, type Issue } from "../../../../lib/production/pet-manifest";
import { importManifestAction } from "../identity-actions";
import { btnPrimary, card, field, label } from "../ui";

export default function RegistrarLote() {
  const router = useRouter();
  const [file, setFile] = useState<{ name: string; text: string } | null>(null);
  const [sha, setSha] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string; issues?: Issue[] } | null>(null);
  const shaOk = /^[0-9a-f]{64}$/.test(sha.trim().toLowerCase());

  async function onFile(f?: File) {
    setMsg(null); setFile(null);
    if (!f) return;
    if (f.size > 4 * 1024 * 1024) return setMsg({ tone: "error", text: "El archivo supera el tamaño permitido." });
    const text = await f.text();
    if (looksPrivate(text)) return setMsg({ tone: "error", text: PRIVATE_FILE_ERROR });
    setFile({ name: f.name, text });
  }
  async function onImport() {
    if (!file || !shaOk) return;
    setBusy(true); setMsg(null);
    const r = await importManifestAction(file.text, sha.trim().toLowerCase());
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error, issues: r.issues });
    const res = r.result;
    setMsg({ tone: "ok", text: res.status === "imported"
      ? `Lote ${res.ref} registrado: ${res.unitCount} identidades numeradas según el manifiesto aprobado.`
      : `El lote ${res.ref} ya estaba registrado con esta misma huella. No se realizó ningún cambio.` });
    router.refresh();
  }

  return <section className={card}>
    <h2 className="text-lg font-black text-slate-950 dark:text-white">Registrar lote desde el manifiesto aprobado</h2>
    <p className="mt-1 text-xs text-slate-500">Usa el manifiesto público generado en «Fabricación por lotes». La huella aprobada es obligatoria: la que trae el propio archivo no basta.</p>
    <div className="mt-4 grid gap-4 md:grid-cols-2">
      <label className={label}>Manifiesto aprobado (.json)
        <input type="file" accept=".json,application/json" className={field} onChange={e => void onFile(e.target.files?.[0])} />
      </label>
      <label className={label}>Huella SHA-256 aprobada (registro externo del propietario)
        <input className={`${field} font-mono`} value={sha} onChange={e => setSha(e.target.value)} placeholder="64 caracteres hexadecimales" spellCheck={false} autoComplete="off" />
      </label>
    </div>
    <button type="button" disabled={!file || !shaOk || busy} onClick={() => void onImport()} className={`${btnPrimary} mt-4`}>
      {busy ? "Verificando y registrando…" : "Verificar y registrar lote"}
    </button>
    {msg && <div role={msg.tone === "error" ? "alert" : "status"} className={`mt-3 rounded-xl border p-3 text-sm ${msg.tone === "error"
      ? "border-red-300 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/40 dark:text-red-200"
      : "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"}`}>
      <p className="font-bold">{msg.text}</p>
      {!!msg.issues?.length && <ul className="mt-1 max-h-48 list-disc overflow-auto pl-4 text-xs">{msg.issues.map((i, k) => <li key={k}>{i.message}</li>)}</ul>}
    </div>}
  </section>;
}
