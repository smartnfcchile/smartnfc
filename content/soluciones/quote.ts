// Cotizador adaptativo de Soluciones NFC: preguntas por solución, resueltas con lógica condicional (sin IA ni servicios
// externos). Las opciones son REQUERIMIENTOS del proyecto, no funcionalidades necesariamente disponibles. Sin precios.
export type SolutionId = "uv" | "extintores" | "activos" | "turismo" | "seguridad" | "corporativas";
export type Field =
  | { id: string; label: string; kind: "select"; options: readonly string[]; required?: boolean }
  | { id: string; label: string; kind: "number"; placeholder?: string; required?: boolean }
  | { id: string; label: string; kind: "text"; placeholder?: string; required?: boolean }
  | { id: string; label: string; kind: "multi"; options: readonly string[]; required?: boolean };

export type QuoteSolution = { id: SolutionId; title: string; short: string; status: "available" | "proposal"; fields: readonly Field[] };

const YES_NO = ["Sí", "No", "Por definir"] as const;

export const QUOTE_SOLUTIONS: readonly QuoteSolution[] = [
  { id: "uv", title: "Radiación UV", short: "Prevención y cuidado en faena", status: "available", fields: [
    { id: "actividad", label: "Actividad económica", kind: "select", required: true, options: ["Acuicultura", "Construcción", "Agrícola", "Minería", "Forestal", "Otra"] },
    { id: "trabajadores", label: "Cantidad de trabajadores expuestos", kind: "number", placeholder: "Ej.: 40", required: true },
    { id: "instalaciones", label: "Cantidad de instalaciones o faenas", kind: "number", placeholder: "Ej.: 3", required: true },
    { id: "llaveros", label: "¿Requiere llaveros personalizados?", kind: "select", options: YES_NO },
    { id: "puntos", label: "Puntos fijos de consulta", kind: "number", placeholder: "Ej.: 5" },
    { id: "plataforma", label: "Necesidades de plataforma y reportes", kind: "multi", options: ["Contenido de prevención actualizable", "Reportes de uso", "Administración por faena", "Por definir"] },
  ] },
  { id: "extintores", title: "Extintores", short: "Información, mantención y trazabilidad", status: "proposal", fields: [
    { id: "tipo", label: "Tipo de empresa", kind: "select", required: true, options: ["Empresa usuaria", "Empresa mantenedora"] },
    { id: "cantidad", label: "Cantidad de extintores", kind: "number", placeholder: "Ej.: 120", required: true },
    { id: "instalaciones", label: "Cantidad de instalaciones", kind: "number", placeholder: "Ej.: 4", required: true },
    { id: "etiquetas", label: "¿Requiere etiquetas NFC y QR?", kind: "select", options: YES_NO },
    { id: "carga", label: "¿Requiere carga masiva de inventario?", kind: "select", options: YES_NO },
    { id: "admin", label: "Necesidades de administración", kind: "multi", options: ["Historial de mantenciones", "Alertas de vencimiento", "Varios usuarios", "Reportes", "Por definir"] },
  ] },
  { id: "activos", title: "Identificación de activos", short: "Fichas NFC y QR para equipos y bienes", status: "proposal", fields: [
    { id: "tipo", label: "Tipo de activos", kind: "select", required: true, options: ["Equipos y herramientas", "Maquinaria", "Vehículos", "Mobiliario", "Otro"] },
    { id: "cantidad", label: "Cantidad de activos", kind: "number", placeholder: "Ej.: 250", required: true },
    { id: "instalaciones", label: "Cantidad de instalaciones o sedes", kind: "number", placeholder: "Ej.: 2", required: true },
    { id: "etiquetas", label: "¿Requiere etiquetas NFC y QR?", kind: "select", options: YES_NO },
    { id: "info", label: "Información por activo", kind: "multi", options: ["Ficha técnica", "Responsable o ubicación", "Documentos y manuales", "Por definir"] },
  ] },
  { id: "turismo", title: "Turismo Inteligente", short: "Destinos con información actualizable", status: "proposal", fields: [
    { id: "org", label: "Tipo de organización", kind: "select", required: true, options: ["Municipalidad", "Operador turístico", "Parque o reserva", "Museo o centro cultural", "Otra"] },
    { id: "puntos", label: "Cantidad de puntos turísticos", kind: "number", placeholder: "Ej.: 12", required: true },
    { id: "ubicacion", label: "Ubicación (comuna o región)", kind: "text", placeholder: "Ej.: Valdivia", required: true },
    { id: "senaletica", label: "¿Requiere señalética personalizada?", kind: "select", options: YES_NO },
    { id: "idiomas", label: "Idiomas requeridos", kind: "multi", options: ["Español", "Inglés", "Portugués", "Otro"] },
    { id: "contenidos", label: "Gestión de contenidos", kind: "multi", options: ["Textos e imágenes", "Audio o video", "Actualización frecuente", "Por definir"] },
  ] },
  { id: "seguridad", title: "Seguridad Ciudadana", short: "Información para la comunidad", status: "proposal", fields: [
    { id: "org", label: "Tipo de organización", kind: "select", required: true, options: ["Municipalidad", "Junta de vecinos", "Condominio", "Otra"] },
    { id: "puntos", label: "Cantidad de puntos inteligentes", kind: "number", placeholder: "Ej.: 20", required: true },
    { id: "ubicacion", label: "Ubicación (comuna o sector)", kind: "text", placeholder: "Ej.: Los Ríos", required: true },
    { id: "senaletica", label: "¿Requiere señalética?", kind: "select", options: YES_NO },
    { id: "info", label: "Información comunitaria", kind: "multi", options: ["Números y direcciones útiles", "Avisos de la comunidad", "Horarios y servicios", "Por definir"] },
    { id: "canales", label: "Canales de asistencia a mostrar", kind: "multi", options: ["Teléfonos institucionales", "WhatsApp de la organización", "Formulario o sitio web", "Por definir"] },
  ] },
  { id: "corporativas", title: "Soluciones corporativas", short: "Proyectos NFC a la medida de tu organización", status: "proposal", fields: [
    { id: "rubro", label: "Rubro de la organización", kind: "text", placeholder: "Ej.: Logística", required: true },
    { id: "objetivo", label: "¿Qué necesitas resolver?", kind: "text", placeholder: "Describe brevemente tu proyecto", required: true },
    { id: "alcance", label: "Cantidad estimada de puntos, etiquetas o personas", kind: "number", placeholder: "Ej.: 100" },
    { id: "plazo", label: "Plazo estimado", kind: "select", options: ["Menos de 1 mes", "1 a 3 meses", "Más de 3 meses", "Por definir"] },
  ] },
];

export const QUOTE_HASH = (id: SolutionId) => `cotizar-${id}`;
export const quoteHref = (id: SolutionId, base = "") => `${base}#${QUOTE_HASH(id)}`;

/** Valida las respuestas requeridas: devuelve los mensajes de error por campo. */
export function validateQuote(sol: QuoteSolution, answers: Record<string, string | string[]>, contact: { name: string; org: string }) {
  const errors: Record<string, string> = {};
  for (const f of sol.fields) {
    const v = answers[f.id];
    const empty = Array.isArray(v) ? v.length === 0 : !v || !String(v).trim();
    if (f.required && empty) errors[f.id] = "Completa este dato.";
    else if (f.kind === "number" && v && !/^\d{1,6}$/.test(String(v).trim())) errors[f.id] = "Ingresa un número entero.";
  }
  if (!contact.name.trim()) errors.name = "Indica tu nombre.";
  if (!contact.org.trim()) errors.org = "Indica tu organización.";
  return errors;
}

/** Mensaje estructurado para WhatsApp. */
export function buildQuoteMessage(sol: QuoteSolution, answers: Record<string, string | string[]>, contact: { name: string; org: string }) {
  const lines = [`Hola, quiero cotizar una solución NFC: *${sol.title}*.`, ""];
  for (const f of sol.fields) {
    const v = answers[f.id];
    const text = Array.isArray(v) ? v.join(", ") : (v ?? "").trim();
    if (text) lines.push(`• ${f.label}: ${text}`);
  }
  lines.push("", `Nombre: ${contact.name.trim()}`, `Organización: ${contact.org.trim()}`);
  if (sol.status === "proposal") lines.push("", "Entiendo que es un proyecto sujeto a evaluación comercial.");
  return lines.join("\n");
}
