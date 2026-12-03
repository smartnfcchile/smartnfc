"use client";
// Cotizador inteligente adaptativo: las preguntas cambian según la solución (lógica condicional local, sin IA ni
// servicios externos). Al final muestra un resumen editable y prepara un mensaje estructurado para WhatsApp.
// No calcula precios, no guarda datos y no envía nada por sí mismo: el usuario decide abrir WhatsApp.
import { useCallback, useEffect, useRef, useState } from "react";
import { Building2, Check, FireExtinguisher, MapPinned, Pencil, Send, ShieldCheck, Sun, Tags, type LucideIcon } from "lucide-react";
import { waSol } from "../../content/soluciones/landing";
import CommercialRequestPanel from "../commercial/CommercialRequestPanel";
import { commercialRequestsEnabled } from "../../content/legal/commercial-requests";
import { QUOTE_HASH, QUOTE_SOLUTIONS, buildQuoteMessage, validateQuote, type Field, type SolutionId } from "../../content/soluciones/quote";
import styles from "./soluciones.module.css";

const PRODUCT: Record<SolutionId, string> = { uv: "SOL_UV", extintores: "SOL_EXTINTORES", activos: "SOL_ACTIVOS", turismo: "SOL_TURISMO", seguridad: "SOL_SEGURIDAD", corporativas: "SOL_CORPORATIVAS" };
const ICONS: Record<SolutionId, LucideIcon> = { uv: Sun, extintores: FireExtinguisher, activos: Tags, turismo: MapPinned, seguridad: ShieldCheck, corporativas: Building2 };
type Answers = Record<string, string | string[]>;
type Step = "choose" | "details" | "summary";

export default function SolucionesQuote() {
  const [solId, setSolId] = useState<SolutionId | null>(null);
  const [step, setStep] = useState<Step>("choose");
  const [answers, setAnswers] = useState<Record<SolutionId, Answers>>({ uv: {}, extintores: {}, activos: {}, turismo: {}, seguridad: {}, corporativas: {} });
  const [contact, setContact] = useState({ name: "", org: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const box = useRef<HTMLDivElement>(null);
  const sol = QUOTE_SOLUTIONS.find(s => s.id === solId) ?? null;
  const cur = solId ? answers[solId] : {};

  const pick = useCallback((id: SolutionId, scroll = false) => {
    setSolId(id); setStep("details"); setErrors({});
    if (scroll) requestAnimationFrame(() => box.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, []);

  // Preselección desde los botones de cada solución (#cotizar-uv, etc.), en esta página o al llegar desde la portada.
  useEffect(() => {
    const read = () => {
      const m = window.location.hash.match(/^#cotizar-(uv|extintores|activos|turismo|seguridad|corporativas)$/);
      if (m) pick(m[1] as SolutionId, true);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [pick]);

  const set = (f: Field, v: string | string[]) => { if (solId) setAnswers(a => ({ ...a, [solId]: { ...a[solId], [f.id]: v } })); };
  const toggle = (f: Field, opt: string) => {
    const list = Array.isArray(cur[f.id]) ? (cur[f.id] as string[]) : [];
    set(f, list.includes(opt) ? list.filter(x => x !== opt) : [...list, opt]);
  };
  const next = () => {
    if (!sol) return;
    const e = validateQuote(sol, cur, contact);
    setErrors(e);
    if (Object.keys(e).length === 0) { setStep("summary"); box.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }
    else box.current?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
  };

  return (
    <div ref={box} className={styles.wizard}>
      <ol className={styles.progress} aria-label="Pasos del cotizador">
        {(["choose", "details", "summary"] as const).map((s, i) => (
          <li key={s} aria-current={step === s ? "step" : undefined} data-done={(["choose", "details", "summary"].indexOf(step) > i) || undefined}>
            <span>{i + 1}</span>{s === "choose" ? "Solución" : s === "details" ? "Tu proyecto" : "Resumen"}
          </li>))}
      </ol>

      <div className={styles.options} role="radiogroup" aria-label="Elige una solución">
        {QUOTE_SOLUTIONS.map(s => { const I = ICONS[s.id]; return (
          <button key={s.id} id={QUOTE_HASH(s.id)} type="button" role="radio" aria-checked={solId === s.id} onClick={() => pick(s.id)} className={styles.option}>
            <span className={styles.optIcon} aria-hidden="true"><I size={22} /></span>
            <b>{s.title}</b><small>{s.short}</small>
            {solId === s.id ? <Check className={styles.optCheck} size={18} aria-hidden="true" /> : null}
          </button>); })}
      </div>

      {sol && step === "details" ? (
        <form className={styles.form} noValidate onSubmit={e => { e.preventDefault(); next(); }} aria-label={`Cotizar ${sol.title}`}>
          <p className={styles.formHint}>Cuéntanos sobre tu proyecto de <b>{sol.title}</b>. Las opciones son requerimientos a evaluar, no funciones garantizadas.</p>
          <div className={styles.fields}>
            {sol.fields.map(f => <FieldInput key={`${sol.id}-${f.id}`} f={f} value={cur[f.id]} error={errors[f.id]} onSet={v => set(f, v)} onToggle={o => toggle(f, o)} />)}
            <label className={styles.field}><span>Nombre<i aria-hidden="true">*</i></span>
              <input value={contact.name} maxLength={80} autoComplete="name" aria-invalid={!!errors.name} onChange={e => setContact(c => ({ ...c, name: e.target.value }))} />
              {errors.name ? <em>{errors.name}</em> : null}</label>
            <label className={styles.field}><span>Organización<i aria-hidden="true">*</i></span>
              <input value={contact.org} maxLength={100} autoComplete="organization" aria-invalid={!!errors.org} onChange={e => setContact(c => ({ ...c, org: e.target.value }))} />
              {errors.org ? <em>{errors.org}</em> : null}</label>
          </div>
          <div className={styles.formActions}><button type="submit" className={styles.primaryBtn}>Ver resumen</button></div>
        </form>
      ) : null}

      {sol && step === "summary" ? (
        <div className={styles.summary} aria-live="polite">
          <div className={styles.summaryHead}>
            <h3>Resumen de tu solicitud · {sol.title}</h3>
            <span className={styles.badge} data-s={sol.status}>{sol.status === "available" ? "Solución disponible" : "Proyecto sujeto a evaluación comercial"}</span>
          </div>
          <dl>
            {sol.fields.map(f => { const v = cur[f.id]; const t = Array.isArray(v) ? v.join(", ") : (v ?? "").trim();
              return t ? <div key={f.id}><dt>{f.label}</dt><dd>{t}</dd></div> : null; })}
            <div><dt>Nombre</dt><dd>{contact.name}</dd></div>
            <div><dt>Organización</dt><dd>{contact.org}</dd></div>
          </dl>
          <p className={styles.fine}>{commercialRequestsEnabled()
            ? "Es una solicitud, no una cotización automática: no se calculan precios. Puedes registrarla en SmartNFC para recibir un folio, o derivarla al equipo comercial por WhatsApp y revisarla antes de enviarla."
            : "Es una solicitud, no una cotización automática: no se calculan precios y no se guarda información en este sitio. La solicitud se deriva al equipo comercial por WhatsApp; podrás revisarla antes de enviarla."}</p>
          <div className={styles.formActions}>
            <button type="button" className={styles.ghostBtn} onClick={() => setStep("details")}><Pencil size={16} aria-hidden="true" />Corregir respuestas</button>
            <a className={styles.primaryBtn} href={waSol(buildQuoteMessage(sol, cur, contact))} target="_blank" rel="noopener noreferrer"><Send size={16} aria-hidden="true" />Solicitar propuesta personalizada</a>
          </div>
          <CommercialRequestPanel key={sol.id} whatsappMessage={buildQuoteMessage(sol, cur, contact)} requireOrganization demoOption defaults={{ name: contact.name, organization: contact.org }}
            draft={{ line: "SOLUCIONES", type: sol.id === "corporativas" ? "CUSTOM_PROJECT" : "QUOTE", product: PRODUCT[sol.id], answers: cur, origin: "/soluciones-nfc" }} />
        </div>
      ) : null}

      {!sol ? <p className={styles.formHint}>Elige una solución para ver las preguntas de tu proyecto.</p> : null}
    </div>
  );
}

function FieldInput({ f, value, error, onSet, onToggle }: { f: Field; value: string | string[] | undefined; error?: string; onSet: (v: string) => void; onToggle: (o: string) => void }) {
  const label = <span>{f.label}{f.required ? <i aria-hidden="true">*</i> : null}</span>;
  const err = error ? <em>{error}</em> : null;
  if (f.kind === "multi") {
    const list = Array.isArray(value) ? value : [];
    return <fieldset className={`${styles.field} ${styles.wide}`} aria-invalid={!!error}><legend>{label}</legend>
      <div className={styles.chips}>{f.options.map(o => <button key={o} type="button" aria-pressed={list.includes(o)} onClick={() => onToggle(o)}>{o}</button>)}</div>{err}</fieldset>;
  }
  const v = typeof value === "string" ? value : "";
  return <label className={styles.field}>{label}
    {f.kind === "select"
      ? <select value={v} aria-invalid={!!error} onChange={e => onSet(e.target.value)}><option value="">Selecciona…</option>{f.options.map(o => <option key={o}>{o}</option>)}</select>
      : <input value={v} aria-invalid={!!error} inputMode={f.kind === "number" ? "numeric" : undefined} placeholder={f.placeholder} maxLength={f.kind === "number" ? 6 : 80} onChange={e => onSet(e.target.value)} />}
    {err}</label>;
}
