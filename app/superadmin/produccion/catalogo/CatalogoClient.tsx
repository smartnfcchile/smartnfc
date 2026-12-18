"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import type { SkuInput, SkuView } from "../../../../lib/production/catalog";
import { createSkuAction, setSkuActiveAction, updateSkuAction } from "../identity-actions";
import { btnGhost, btnPrimary, card, field, label } from "../ui";

type Form = { sku: string; line: string; name: string; attrs: string; widthMm: string; heightMm: string; material: string; chipModel: string; specStatus: string };
const empty = (line: string): Form => ({ sku: "", line, name: "", attrs: "", widthMm: "", heightMm: "", material: "", chipModel: "", specStatus: "REFERENCE" });
const toForm = (s: SkuView): Form => ({ sku: s.sku, line: s.line, name: s.name, attrs: Object.entries(s.attributes).map(([k, v]) => `${k}=${v}`).join(", "),
  widthMm: s.widthMm ?? "", heightMm: s.heightMm ?? "", material: s.material ?? "", chipModel: s.chipModel ?? "", specStatus: s.specStatus });
function toInput(f: Form): SkuInput {
  const attributes: Record<string, string> = {};
  for (const part of f.attrs.split(",").map(p => p.trim()).filter(Boolean)) { const [k, ...v] = part.split("="); attributes[k.trim()] = v.join("=").trim(); }
  return { sku: f.sku, line: f.line, name: f.name, attributes, widthMm: f.widthMm || null, heightMm: f.heightMm || null,
    material: f.material || null, chipModel: f.chipModel || null, specStatus: f.specStatus };
}
const SPEC: Record<string, string> = { REFERENCE: "Referencial", CONFIRMED: "Confirmada" };

export default function CatalogoClient({ skus, lines }: { skus: SkuView[]; lines: string[] }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [form, setForm] = useState<Form>(empty(lines[0]));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));

  async function submit() {
    setBusy(true); setMsg(null);
    const r = editing === "new" ? await createSkuAction(toInput(form)) : await updateSkuAction(String(editing), toInput(form));
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error });
    setMsg({ tone: "ok", text: `SKU ${r.sku.sku} guardado. El cambio quedó auditado.` });
    setEditing(null); router.refresh();
  }
  async function toggle(s: SkuView) {
    setBusy(true); setMsg(null);
    const r = await setSkuActiveAction(s.id, !s.active);
    setBusy(false);
    if (!r.ok) return setMsg({ tone: "error", text: r.error });
    setMsg({ tone: "ok", text: `SKU ${r.sku.sku} ${r.sku.active ? "habilitado" : "deshabilitado (conserva su historial; no se asigna a nuevas unidades)"}.` });
    router.refresh();
  }

  return <div className="space-y-5">
    {msg && <p role={msg.tone === "error" ? "alert" : "status"} className={`rounded-xl border p-3 text-sm font-bold ${msg.tone === "error" ? "border-red-300 bg-red-50 text-red-900" : "border-emerald-300 bg-emerald-50 text-emerald-900"}`}>{msg.text}</p>}
    <section className={card}>
      <div className="flex items-center gap-3">
        <h2 className="mr-auto text-lg font-black text-slate-950 dark:text-white">Modelos ({skus.length})</h2>
        <button type="button" className={btnPrimary} onClick={() => { setEditing("new"); setForm(empty(lines[0])); setMsg(null); }}>Nuevo modelo</button>
      </div>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-slate-500"><tr>
            <th className="py-2 pr-3">SKU</th><th className="py-2 pr-3">Nombre comercial</th><th className="py-2 pr-3">Variante</th><th className="py-2 pr-3">Dimensiones</th>
            <th className="py-2 pr-3">Materialidad / chip</th><th className="py-2 pr-3">Especificación</th><th className="py-2 pr-3">Unidades</th><th className="py-2 pr-3">Estado</th><th className="py-2" />
          </tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{skus.map(s => <tr key={s.id} className={s.active ? "" : "opacity-60"}>
            <td className="py-2 pr-3 font-mono text-xs font-bold">{s.sku}<span className="block font-sans text-[10px] font-normal text-slate-500">{s.line}</span></td>
            <td className="py-2 pr-3">{s.name}</td>
            <td className="py-2 pr-3 font-mono text-[11px]">{Object.entries(s.attributes).map(([k, v]) => `${k}=${v}`).join(" ")}</td>
            <td className="py-2 pr-3 text-xs">{s.widthMm ? `${s.widthMm} × ${s.heightMm ?? "—"} mm` : "—"}</td>
            <td className="py-2 pr-3 text-xs">{s.material ?? "por definir"} / {s.chipModel ?? "por definir"}</td>
            <td className="py-2 pr-3 text-xs"><span className={`rounded-lg px-2 py-0.5 font-bold ${s.specStatus === "CONFIRMED" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{SPEC[s.specStatus]}</span></td>
            <td className="py-2 pr-3">{s.units}</td>
            <td className="py-2 pr-3 text-xs font-bold">{s.active ? "Habilitado" : "Deshabilitado"}</td>
            <td className="py-2 whitespace-nowrap">
              <button type="button" className="mr-3 text-xs font-bold text-blue-700 hover:underline" onClick={() => { setEditing(s.id); setForm(toForm(s)); setMsg(null); }}>Editar</button>
              <button type="button" disabled={busy} className="text-xs font-bold text-slate-600 hover:underline" onClick={() => void toggle(s)}>{s.active ? "Deshabilitar" : "Habilitar"}</button>
            </td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>

    {editing && <section className={card}>
      <h2 className="text-lg font-black text-slate-950 dark:text-white">{editing === "new" ? "Nuevo modelo" : `Editar ${form.sku}`}</h2>
      {editing !== "new" && <p className="mt-1 text-xs text-slate-500">El código SKU y la familia son permanentes y no se editan.</p>}
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        <label className={label}>Código SKU<input className={`${field} font-mono`} value={form.sku} onChange={set("sku")} disabled={editing !== "new"} placeholder="PET-STD-PM" /></label>
        <label className={label}>Familia<select className={field} value={form.line} onChange={set("line")} disabled={editing !== "new"}>{lines.map(l => <option key={l}>{l}</option>)}</select></label>
        <label className={label}>Nombre comercial<input className={field} value={form.name} onChange={set("name")} /></label>
        <label className={`${label} md:col-span-3`}>Variante (clave=valor, separadas por coma)<input className={`${field} font-mono`} value={form.attrs} onChange={set("attrs")} placeholder="tier=STD, species=DOG, sex=M" /></label>
        <label className={label}>Ancho (mm)<input className={field} inputMode="decimal" value={form.widthMm} onChange={set("widthMm")} /></label>
        <label className={label}>Alto (mm)<input className={field} inputMode="decimal" value={form.heightMm} onChange={set("heightMm")} /></label>
        <label className={label}>Especificación<select className={field} value={form.specStatus} onChange={set("specStatus")}>
          <option value="REFERENCE">Referencial (pendiente de validación física)</option><option value="CONFIRMED">Confirmada (validada físicamente)</option></select></label>
        <label className={label}>Materialidad<input className={field} value={form.material} onChange={set("material")} placeholder="por definir" /></label>
        <label className={label}>Modelo de chip<input className={field} value={form.chipModel} onChange={set("chipModel")} placeholder="por definir" /></label>
      </div>
      <div className="mt-4 flex gap-2">
        <button type="button" disabled={busy} className={btnPrimary} onClick={() => void submit()}>Guardar</button>
        <button type="button" className={btnGhost} onClick={() => setEditing(null)}>Cancelar</button>
      </div>
    </section>}
  </div>;
}
