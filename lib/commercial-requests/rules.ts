// B2 · Reglas puras de las solicitudes comerciales de SmartNFC (sin red ni base de datos).
// Son oportunidades comerciales PROPIAS de SmartNFC: no usan el modelo `Lead` (CRM de las empresas clientes) ni se
// mezclan con datos administrados por empresas usuarias. Solo se piden los datos personales necesarios para responder.
import { createHash, randomBytes } from "node:crypto";
import { COMMERCIAL_CONSENT_VERSION } from "../../content/legal/commercial-requests";
import { CATALOG, isReserved, type CatalogId, type CommercialLine as CatalogLine } from "../commercial/catalog";

export const COMMERCIAL_LINES = ["PERSONAS", "MASCOTAS", "LOCALES", "EMPRESAS", "SOLUCIONES"] as const;
export type CommercialLine = (typeof COMMERCIAL_LINES)[number];
export const REQUEST_TYPES = ["PURCHASE", "QUOTE", "DEMO", "WHOLESALE", "CUSTOM_PROJECT"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const REQUEST_STATUSES = ["NEW", "IN_REVIEW", "CONTACTED", "QUOTE_SENT", "NEGOTIATION", "WON", "LOST", "ARCHIVED"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const OPEN_STATUSES: readonly RequestStatus[] = ["NEW", "IN_REVIEW", "CONTACTED", "QUOTE_SENT", "NEGOTIATION"];

export const LINE_LABELS: Record<CommercialLine, string> = { PERSONAS: "Personas", MASCOTAS: "Mascotas", LOCALES: "Locales", EMPRESAS: "Empresas", SOLUCIONES: "Soluciones NFC" };
export const TYPE_LABELS: Record<RequestType, string> = { PURCHASE: "Compra asistida", QUOTE: "Cotización", DEMO: "Demostración", WHOLESALE: "Distribución mayorista", CUSTOM_PROJECT: "Proyecto personalizado" };
export const STATUS_LABELS: Record<RequestStatus, string> = {
  NEW: "Nueva", IN_REVIEW: "En revisión", CONTACTED: "Contactada", QUOTE_SENT: "Cotización enviada",
  NEGOTIATION: "En negociación", WON: "Ganada", LOST: "Perdida", ARCHIVED: "Archivada",
};

/** Tipos admitidos por línea. Distribución mayorista solo donde existe un programa (Mascotas, Soluciones). */
export const TYPES_BY_LINE: Record<CommercialLine, readonly RequestType[]> = {
  PERSONAS: ["PURCHASE", "QUOTE"],
  MASCOTAS: ["PURCHASE", "WHOLESALE"],
  LOCALES: ["QUOTE", "DEMO"],
  EMPRESAS: ["QUOTE", "DEMO"],
  SOLUCIONES: ["QUOTE", "DEMO", "CUSTOM_PROJECT", "WHOLESALE"],
};
/** Organización obligatoria: negocios, empresas, proyectos y distribución. */
const ORG_REQUIRED = (line: CommercialLine, type: RequestType) => line === "LOCALES" || line === "EMPRESAS" || line === "SOLUCIONES" || type === "WHOLESALE";
const CODE: Record<CommercialLine, string> = { PERSONAS: "PER", MASCOTAS: "PET", LOCALES: "LOC", EMPRESAS: "EMP", SOLUCIONES: "SOL" };
export { COMMERCIAL_CONSENT_VERSION };
export const ORIGINS = ["/", "/personas", "/mascotas", "/local", "/empresas", "/soluciones-nfc"] as const;
export const DEDUP_WINDOW_MS = 15 * 60 * 1000;
export const LIMITS = { name: 80, org: 120, email: 120, location: 80, product: 40, answerKeys: 40, answerText: 500, answerItems: 20, answersJson: 6000, quantityMax: 100000, note: 2000 } as const;

/** Productos válidos por línea: ids del catálogo comercial de la misma línea (incluye reservados, sin montos). */
export function productAllowed(line: CommercialLine, type: RequestType, product: string): boolean {
  if (product === "PARTNER_PROGRAMS") return type === "WHOLESALE";
  const entry = CATALOG.find(e => e.id === product);
  return !!entry && entry.line === (line.toLowerCase() as CatalogLine) && (type !== "PURCHASE" || !isReserved(entry.id as CatalogId));
}

export type AnswerValue = string | number | boolean | string[];
export type CommercialRequestInput = {
  line: CommercialLine; type: RequestType; product: string;
  contactName: string; organization: string | null; email: string | null; phone: string | null; location: string | null;
  quantity: number | null; answers: Record<string, AnswerValue>; origin: (typeof ORIGINS)[number];
  idempotencyKey: string; consentVersion: string;
};
export type ValidationResult = { ok: true; value: CommercialRequestInput } | { ok: false; errors: Record<string, string> };

const CONTROL = /[\u0000-\u001f\u007f]/g;
const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const s = v.replace(CONTROL, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
const tooLong = (v: unknown, max: number) => typeof v === "string" && v.trim().length > max;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9_.-]{1,40}$/;
const is = <T extends string>(list: readonly T[], v: unknown): v is T => typeof v === "string" && (list as readonly string[]).includes(v);

/** Valida y normaliza en servidor. El cliente nunca es fuente de verdad. */
export function validateCommercialRequest(raw: unknown): ValidationResult {
  const errors: Record<string, string> = {};
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (typeof r.website === "string" && r.website.trim()) errors.form = "Solicitud no válida."; // trampa para bots
  if (!is(COMMERCIAL_LINES, r.line)) errors.line = "Línea comercial no válida.";
  if (!is(REQUEST_TYPES, r.type)) errors.type = "Tipo de solicitud no válido.";
  const line = r.line as CommercialLine, type = r.type as RequestType;
  if (!errors.line && !errors.type && !TYPES_BY_LINE[line].includes(type)) errors.type = "Tipo de solicitud no disponible para esta línea.";
  const product = clean(r.product, LIMITS.product);
  if (!product || (!errors.line && !errors.type && !productAllowed(line, type, product))) errors.product = "Producto o solución no válido.";

  const contactName = clean(r.contactName, LIMITS.name);
  if (!contactName || contactName.length < 2 || tooLong(r.contactName, LIMITS.name)) errors.contactName = "Indica tu nombre.";
  const organization = clean(r.organization, LIMITS.org);
  if (tooLong(r.organization, LIMITS.org)) errors.organization = "Nombre demasiado largo.";
  else if (!errors.line && !errors.type && ORG_REQUIRED(line, type) && !organization) errors.organization = "Indica tu empresa u organización.";
  const email = clean(r.email, LIMITS.email)?.toLowerCase() ?? null;
  if (email && (!EMAIL.test(email) || tooLong(r.email, LIMITS.email))) errors.email = "Correo no válido.";
  const phoneRaw = clean(r.phone, 30);
  const phoneDigits = phoneRaw?.replace(/[\s().-]/g, "") ?? null;
  if (phoneDigits && !/^\+?\d{8,15}$/.test(phoneDigits)) errors.phone = "Teléfono no válido.";
  if (!email && !phoneDigits) errors.contact = "Indica un correo o un teléfono para contactarte.";
  const location = clean(r.location, LIMITS.location);
  if (tooLong(r.location, LIMITS.location)) errors.location = "Ubicación demasiado larga.";

  let quantity: number | null = null;
  if (r.quantity !== undefined && r.quantity !== null && r.quantity !== "") {
    const n = Number(r.quantity);
    if (!Number.isInteger(n) || n < 1 || n > LIMITS.quantityMax) errors.quantity = "Cantidad no válida.";
    else quantity = n;
  }

  const answers: Record<string, AnswerValue> = {};
  if (r.answers !== undefined && (typeof r.answers !== "object" || r.answers === null || Array.isArray(r.answers))) errors.answers = "Respuestas no válidas.";
  else {
    const entries = Object.entries((r.answers ?? {}) as Record<string, unknown>);
    if (entries.length > LIMITS.answerKeys) errors.answers = "Demasiadas respuestas.";
    for (const [k, v] of entries.slice(0, LIMITS.answerKeys)) {
      if (!KEY.test(k)) { errors.answers = "Respuestas no válidas."; break; }
      if (typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) answers[k] = v;
      else if (typeof v === "string") { const s = clean(v, LIMITS.answerText); if (s) answers[k] = s; }
      else if (Array.isArray(v) && v.length <= LIMITS.answerItems && v.every(x => typeof x === "string")) answers[k] = v.map(x => clean(x, 120)).filter((x): x is string => !!x);
      else if (v !== null && v !== undefined) { errors.answers = "Respuestas no válidas."; break; }
    }
    if (JSON.stringify(answers).length > LIMITS.answersJson) errors.answers = "Respuestas demasiado extensas.";
  }

  if (!is(ORIGINS, r.origin)) errors.origin = "Origen no válido.";
  if (typeof r.idempotencyKey !== "string" || !UUID.test(r.idempotencyKey)) errors.idempotencyKey = "Solicitud no válida.";
  if (r.consent !== true || r.consentVersion !== COMMERCIAL_CONSENT_VERSION) errors.consent = "Debes aceptar el registro de tu solicitud.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return { ok: true, value: {
    line, type, product: product!, contactName: contactName!, organization, email, phone: phoneDigits, location, quantity, answers,
    origin: r.origin as CommercialRequestInput["origin"], idempotencyKey: (r.idempotencyKey as string).toLowerCase(), consentVersion: COMMERCIAL_CONSENT_VERSION,
  } };
}

const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v as object).sort().map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}` : JSON.stringify(v);

/** Huella del contenido: el mismo pedido reenviado (otra pestaña, doble envío) se reconoce sin depender del navegador. */
export function requestFingerprint(v: CommercialRequestInput): string {
  const contact = `${v.email ?? ""}|${v.phone ?? ""}|${v.contactName.toLowerCase()}`;
  return createHash("sha256").update(`${v.line}|${v.type}|${v.product}|${v.quantity ?? ""}|${contact}|${stable(v.answers)}`).digest("hex");
}

const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // sin 0/O ni 1/I
/** Folio comercial: SNFC-<línea>-<AAMMDD>-<5 caracteres>. Único por índice; el servicio reintenta si colisiona. */
export function generateFolio(line: CommercialLine, now: Date, rand: (n: number) => Uint8Array = n => randomBytes(n)): string {
  const d = now.toISOString().slice(2, 10).replace(/-/g, "");
  const suffix = Array.from(rand(5), b => ALPHABET[b % ALPHABET.length]).join("");
  return `SNFC-${CODE[line]}-${d}-${suffix}`;
}

/** Cambios de estado: cualquier estado distinto del actual, excepto volver a «Nueva». */
export function canTransition(from: RequestStatus, to: RequestStatus): boolean {
  return is(REQUEST_STATUSES, to) && to !== from && to !== "NEW";
}
