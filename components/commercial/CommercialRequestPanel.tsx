"use client";

// B2 · Registro de una solicitud comercial en SmartNFC (reutilizado por los cotizadores existentes).
// Flujo: datos de contacto → confirmación → registro → folio → opción de continuar por WhatsApp (nunca automática).
// El folio se muestra solo si el servidor confirmó el guardado. Un envío en curso bloquea el botón y la misma clave de
// idempotencia acompaña los reintentos: el servidor devuelve el mismo folio en vez de duplicar la solicitud.
// Sin cookies ni almacenamiento local. Oculto mientras NEXT_PUBLIC_COMMERCIAL_REQUESTS_ENABLED no sea "1".
import { useId, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { COMMERCIAL_CONSENT_LABEL, COMMERCIAL_CONSENT_VERSION, COMMERCIAL_DATA_NOTE, commercialRequestsEnabled } from "../../content/legal/commercial-requests";
import { SALES_WHATSAPP_DIGITS } from "../../content/locales/contact";
import { PRIVACY_PATH } from "../../content/legal/privacy";
import styles from "./commercial-request.module.css";

type Answer = string | number | boolean | string[];
export type CommercialRequestDraft = {
  line: "PERSONAS" | "MASCOTAS" | "LOCALES" | "EMPRESAS" | "SOLUCIONES";
  type: "PURCHASE" | "QUOTE" | "DEMO" | "WHOLESALE" | "CUSTOM_PROJECT";
  product: string;
  quantity?: number | null;
  answers: Record<string, Answer>;
  origin: "/" | "/personas" | "/mascotas" | "/local" | "/empresas" | "/soluciones-nfc";
};

type State = { kind: "form" } | { kind: "sending" } | { kind: "done"; folio: string } | { kind: "error"; message: string };

/** Respuestas planas (texto, número, sí/no o lista de textos) a partir de un modelo de cotizador. Omite objetos y vacíos. */
export function flatAnswers(o: object): Record<string, Answer> {
  const out: Record<string, Answer> = {};
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === "string" ? v.trim() : typeof v === "number" ? Number.isFinite(v) : typeof v === "boolean") out[k] = v as Answer;
    else if (Array.isArray(v) && v.length && v.every(x => typeof x === "string")) out[k] = v as string[];
  }
  return out;
}

const waUrl = (text: string) => `https://wa.me/${SALES_WHATSAPP_DIGITS}?text=${encodeURIComponent(text)}`;
const newKey = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : "00000000-0000-4000-8000-" + Date.now().toString(16).padStart(12, "0").slice(-12));

export default function CommercialRequestPanel({ draft, whatsappMessage, requireOrganization = false, organizationLabel = "Empresa u organización", defaults, demoOption = false }: {
  draft: CommercialRequestDraft; whatsappMessage: string; requireOrganization?: boolean; organizationLabel?: string; demoOption?: boolean;
  defaults?: { name?: string; organization?: string; location?: string };
}) {
  const id = useId();
  const key = useRef<string>(newKey());
  const inFlight = useRef(false); // bloqueo inmediato: el estado de React no cambia dentro del mismo evento
  const [f, setF] = useState({ contactName: defaults?.name ?? "", organization: defaults?.organization ?? "", email: "", phone: "", location: defaults?.location ?? "", website: "" });
  const [consent, setConsent] = useState(false);
  const [demo, setDemo] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [state, setState] = useState<State>({ kind: "form" });
  if (!commercialRequestsEnabled()) return null;

  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF(v => ({ ...v, [k]: e.target.value }));
  const localErrors = () => {
    const e: Record<string, string> = {};
    if (f.contactName.trim().length < 2) e.contactName = "Indica tu nombre.";
    if (requireOrganization && !f.organization.trim()) e.organization = "Indica tu empresa u organización.";
    if (!f.email.trim() && !f.phone.trim()) e.contact = "Indica un correo o un teléfono para contactarte.";
    if (!consent) e.consent = "Debes aceptar el registro de tu solicitud.";
    return e;
  };

  const submit = async (ev: FormEvent) => {
    ev.preventDefault();
    if (state.kind === "sending" || state.kind === "done" || inFlight.current) return; // evita dobles envíos
    const e = localErrors(); setErrors(e);
    if (Object.keys(e).length) return;
    inFlight.current = true;
    setState({ kind: "sending" });
    try {
      const res = await fetch("/api/public/commercial-requests", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ ...draft, type: demo ? "DEMO" : draft.type, ...f, organization: f.organization || null, email: f.email || null, phone: f.phone || null, location: f.location || null,
          consent: true, consentVersion: COMMERCIAL_CONSENT_VERSION, idempotencyKey: key.current }),
      });
      const data = await res.json().catch(() => ({}));
      if ((res.status === 200 || res.status === 201) && typeof data.folio === "string") { setState({ kind: "done", folio: data.folio }); return; }
      if (res.status === 400 && data.errors) { setErrors(data.errors); setState({ kind: "form" }); return; }
      setState({ kind: "error", message: typeof data.error === "string" ? data.error : "No pudimos registrar tu solicitud." });
    } catch {
      setState({ kind: "error", message: "No pudimos conectar con SmartNFC." });
    } finally {
      inFlight.current = false;
    }
  };

  if (state.kind === "done") return (
    <section className={styles.panel} aria-labelledby={`${id}-t`}>
      <div className={styles.done} role="status">
        <h4 id={`${id}-t`}>Solicitud registrada</h4>
        <p className={styles.muted}>Tu folio comercial es</p>
        <p className={styles.folio}>{state.folio}</p>
        <p className={styles.muted}>Nuestro equipo te contactará. Si quieres, puedes continuar la conversación por WhatsApp indicando tu folio.</p>
      </div>
      <div className={styles.actions}>
        <a className={styles.btn} href={waUrl(`${whatsappMessage}\n\nFolio: ${state.folio}`)} target="_blank" rel="noopener noreferrer">Continuar por WhatsApp</a>
      </div>
    </section>
  );

  const err = (k: string) => errors[k] ? <small id={`${id}-${k}-e`}>{errors[k]}</small> : null;
  return (
    <section className={styles.panel} aria-labelledby={`${id}-t`}>
      <h4 id={`${id}-t`}>Registrar mi solicitud en SmartNFC</h4>
      <p className={styles.muted}>Recibirás un folio para hacer seguimiento. {COMMERCIAL_DATA_NOTE}</p>
      <form onSubmit={submit} noValidate>
        <div className={styles.fields}>
          <label className={styles.field}>Nombre<input autoComplete="name" maxLength={80} value={f.contactName} onChange={set("contactName")} aria-invalid={!!errors.contactName} />{err("contactName")}</label>
          {requireOrganization || defaults?.organization !== undefined ? <label className={styles.field}>{organizationLabel}{requireOrganization ? "" : " (opcional)"}<input autoComplete="organization" maxLength={120} value={f.organization} onChange={set("organization")} aria-invalid={!!errors.organization} />{err("organization")}</label> : null}
          <label className={styles.field}>Correo<input type="email" autoComplete="email" maxLength={120} value={f.email} onChange={set("email")} aria-invalid={!!errors.email} />{err("email")}</label>
          <label className={styles.field}>Teléfono o WhatsApp<input type="tel" autoComplete="tel" maxLength={30} value={f.phone} onChange={set("phone")} aria-invalid={!!errors.phone} />{err("phone")}</label>
          <label className={styles.field}>Ciudad o región (opcional)<input autoComplete="address-level2" maxLength={80} value={f.location} onChange={set("location")} /></label>
        </div>
        {demoOption && <label className={styles.consent}><input type="checkbox" checked={demo} onChange={e => setDemo(e.target.checked)} /><span>Prefiero partir con una demostración</span></label>}
        <label className={styles.hp} aria-hidden="true">Sitio web<input tabIndex={-1} autoComplete="off" value={f.website} onChange={set("website")} /></label>
        <p className="fl-error" role="alert">{errors.contact ?? errors.form ?? ""}</p>
        <label className={styles.consent}><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>{COMMERCIAL_CONSENT_LABEL} <Link href={PRIVACY_PATH} prefetch={false} target="_blank" rel="noopener">Aviso de privacidad</Link>.</span></label>
        <p className="fl-error" role="alert">{errors.consent ?? ""}</p>
        {state.kind === "error" && <p className="fl-error" role="alert">{state.message} No podemos confirmar el registro sin un folio. Si vuelves a intentarlo y ya se había guardado, recibirás el mismo folio, sin duplicarla.</p>}
        <div className={styles.actions}>
          <button type="submit" className={styles.btn} disabled={state.kind === "sending"} aria-busy={state.kind === "sending"}>
            {state.kind === "sending" ? "Registrando…" : state.kind === "error" ? "Reintentar registro" : "Registrar solicitud"}
          </button>
          {state.kind === "error" && <a className={styles.btnGhost} href={waUrl(whatsappMessage)} target="_blank" rel="noopener noreferrer">Continuar por WhatsApp</a>}
        </div>
      </form>
    </section>
  );
}
