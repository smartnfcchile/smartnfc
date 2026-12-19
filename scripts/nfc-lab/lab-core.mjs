// SmartNFC Core · P3a — núcleo del laboratorio NFC (prueba de concepto). Módulo ES sin dependencias: lo usan la página
// del laboratorio (navegador) y las pruebas (Node). Identidades 100 % FICTICIAS: no existen en ninguna base de datos.
//
// Los códigos de laboratorio tienen la longitud de un código Pet real (27) pero contienen caracteres que el alfabeto
// real excluye (L, 0, 1): no pueden coincidir nunca con un código comercial (`lib/pet/codes.ts`).

export const LAB_ORIGIN = "https://www.smartnfc.cl";
export const LAB_BATCH = "LAB-P3A-NFC";
export const LAB_MARK = "LABORATORIO P3a — NO COMERCIALIZAR";
const REAL_ALPHABET = "ABCDEFGHJKMNPQRSTWXYZ23456789";

const labCode = serial => `LABP3A${"0".repeat(17)}${String(serial).padStart(4, "0")}`;

/** Las cinco identidades ficticias del laboratorio (deterministas). */
export const LAB_IDENTITIES = Object.freeze([1, 2, 3, 4, 5].map(serial => Object.freeze({
  serial,
  label: `LAB-P3A-${String(serial).padStart(4, "0")}`,
  publicCode: labCode(serial),
  qrUrl: `${LAB_ORIGIN}/pet/${labCode(serial)}?s=qr`,
  nfcUrl: `${LAB_ORIGIN}/pet/${labCode(serial)}?s=nfc`,
})));

/** Un código de laboratorio nunca puede ser un código Pet real. */
export const isRealAlphabetCode = code =>
  typeof code === "string" && (code.length === 27 || code.length === 12) && [...code].every(c => REAL_ALPHABET.includes(c));

/**
 * Interpreta el contenido de un QR (o una entrada manual) y devuelve la identidad de laboratorio esperada.
 * Acepta exactamente la URL QR de laboratorio; en modo manual también el número (`1`, `0001`), la etiqueta o el código.
 * Rechaza: vacío, desconocido, otro lote (cualquier URL /pet/ que no sea de laboratorio, incluidas las comerciales).
 */
export function resolveIdentity(input, { manual = false } = {}) {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) return { ok: false, reason: "EMPTY", message: "No se recibió ningún código." };
  if (raw.length > 300) return { ok: false, reason: "INVALID", message: "Contenido demasiado largo para un QR de laboratorio." };
  const byQr = LAB_IDENTITIES.find(i => i.qrUrl === raw);
  if (byQr) return { ok: true, identity: byQr, source: manual ? "MANUAL" : "QR" };
  if (manual) {
    const up = raw.toUpperCase();
    const n = /^\d{1,4}$/.test(up) ? Number(up) : NaN;
    const m = LAB_IDENTITIES.find(i => i.serial === n || i.label === up || i.publicCode === up);
    if (m) return { ok: true, identity: m, source: "MANUAL" };
  }
  const pet = /^https:\/\/(www\.)?smartnfc\.cl\/pet\/([A-Za-z0-9]+)(\?.*)?$/.exec(raw);
  if (pet) {
    if (LAB_IDENTITIES.some(i => i.publicCode === pet[2]))
      return { ok: false, reason: "WRONG_VARIANT", message: "Es una identidad de laboratorio, pero no su URL QR (¿se escaneó un NFC o se alteró la URL?)." };
    return { ok: false, reason: "OTHER_BATCH", message: isRealAlphabetCode(pet[2])
      ? "QR de un lote comercial o de otro lote: el laboratorio solo acepta las 5 identidades ficticias LAB-P3A."
      : "QR /pet/ desconocido: no pertenece al lote de laboratorio." };
  }
  return { ok: false, reason: "UNKNOWN", message: "Código desconocido: no corresponde a ninguna identidad de laboratorio." };
}

/** Normaliza el resultado de una lectura NFC: { serial, records:[{recordType, mediaType, data}] }. */
export function normalizeReading(reading) {
  const serial = typeof reading?.serialNumber === "string" ? reading.serialNumber : "";
  const records = (reading?.records ?? []).map(r => ({
    recordType: String(r.recordType ?? ""), mediaType: r.mediaType ? String(r.mediaType) : "", data: typeof r.data === "string" ? r.data : "",
  }));
  return { serial, records };
}

/** Clasifica el contenido previo del chip. BLANK permite escribir sin autorización; OTHER exige autorización expresa. */
export function classifyPreRead(pre, identity) {
  const meaningful = pre.records.filter(r => r.recordType !== "empty");
  if (!meaningful.length) return { state: "BLANK", message: "Chip sin contenido NDEF: se puede programar." };
  if (meaningful.length === 1 && meaningful[0].recordType === "url" && meaningful[0].data === identity.nfcUrl)
    return { state: "SAME", message: "El chip ya contiene exactamente la URL de esta identidad: basta verificar." };
  const lab = meaningful.map(r => LAB_IDENTITIES.find(i => i.nfcUrl === r.data)).find(Boolean);
  return { state: "OTHER", message: lab
    ? `El chip ya está programado con OTRA identidad de laboratorio (${lab.label}). No sobrescribir sin autorización expresa.`
    : "El chip contiene información distinta. No sobrescribir sin autorización expresa." };
}

/**
 * Decide APROBADO / RECHAZADO. Nunca aprueba por el solo éxito de la escritura: exige una lectura posterior,
 * hecha DESPUÉS de confirmar el retiro del chip, con un único registro URL idéntico a la URL NFC esperada.
 * El UID (serialNumber) es evidencia complementaria: si ambos están disponibles y difieren, se rechaza (chip distinto);
 * si falta, se informa la limitación pero no basta para aprobar ni para rechazar.
 * Una identidad ingresada a mano no prueba la lectura del QR físico: sin motivos de rechazo, el resultado es
 * «SOLO DIAGNÓSTICO», nunca «APROBADO».
 */
export function evaluate({ identity, source, mode, pre, write, removalConfirmedAt, post, previouslyApproved = false }) {
  const reasons = [], notes = [];
  if (!identity) reasons.push("Sin identidad esperada.");
  if (mode === "WRITE" && !write?.ok) reasons.push(`Escritura fallida${write?.error ? ` (${write.error})` : ""}.`);
  if (mode === "VERIFY" && pre?.classification !== "SAME") reasons.push("Verificación sin escritura solo procede si el chip ya contenía la URL esperada.");
  if (!removalConfirmedAt) reasons.push("No se confirmó el retiro del chip antes de la lectura de verificación.");
  if (!post?.ok) reasons.push(`Lectura de verificación fallida${post?.error ? ` (${post.error})` : ""}.`);
  else {
    if (removalConfirmedAt && !(post.at > removalConfirmedAt)) reasons.push("La lectura de verificación es anterior a la confirmación de retiro.");
    if (mode === "WRITE" && write?.at && !(post.at > write.at)) reasons.push("La lectura de verificación no es posterior a la escritura.");
    const meaningful = post.reading.records.filter(r => r.recordType !== "empty");
    if (meaningful.length !== 1) reasons.push(`Se esperaba exactamente 1 registro NDEF; se leyeron ${meaningful.length}.`);
    const rec = meaningful[0];
    if (rec && rec.recordType !== "url") reasons.push(`Tipo de registro «${rec.recordType}»; se esperaba «url».`);
    if (rec && identity && rec.data !== identity.nfcUrl) reasons.push(`URL leída distinta de la esperada: «${rec.data.slice(0, 120)}».`);
    const a = pre?.reading?.serial, b = post.reading.serial;
    if (a && b && a !== b) reasons.push(`Chip distinto: UID inicial ${a}, UID en la verificación ${b}.`);
    if (!a || !b) notes.push("UID no disponible en alguna lectura: sin evidencia complementaria de que sea el mismo chip.");
  }
  if (source !== "QR") notes.push("Identidad ingresada manualmente: no hay evidencia de lectura del QR físico.");
  if (previouslyApproved) notes.push("Esta unidad ya tenía una verificación aprobada en este registro: reprocesamiento.");
  const result = reasons.length ? "RECHAZADO" : source === "QR" ? "APROBADO" : "SOLO DIAGNÓSTICO";
  return { result, reasons, notes };
}

/** Clasifica errores de Web NFC en categorías del laboratorio. */
export function classifyError(err) {
  const name = err?.name ?? "";
  if (name === "AbortError") return { code: "CANCELLED", text: "Operación cancelada." };
  if (name === "NotAllowedError") return { code: "NOT_ALLOWED", text: "Permiso NFC denegado, o el chip ya tenía datos y no se autorizó sobrescribir." };
  if (name === "NotSupportedError") return { code: "NOT_SUPPORTED", text: "No hay un adaptador NFC compatible con Web NFC." };
  if (name === "NotReadableError") return { code: "NOT_READABLE", text: "El navegador no puede acceder al adaptador NFC (¿NFC desactivado en el teléfono?)." };
  if (name === "NetworkError") return { code: "TRANSFER_FAILED", text: "La transferencia falló (¿se retiró el chip durante la operación?)." };
  if (name === "ReadError") return { code: "UNREADABLE", text: "Chip ilegible o incompatible (readingerror)." };
  if (name === "TimeoutError") return { code: "TIMEOUT", text: "Tiempo de espera agotado sin acercar un chip." };
  return { code: "ERROR", text: `${name || "Error"}: ${String(err?.message ?? err).slice(0, 160)}` };
}

/** Celda CSV segura: comillas RFC 4180 y neutralización de fórmulas de hoja de cálculo. */
export function csvCell(v) {
  let s = String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  if (/^[\s]*[=+\-@＝＋－＠\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const LOG_COLUMNS = ["registro", "fecha_utc", "entorno", "unidad", "codigo_publico", "origen_identidad", "modo",
  "contenido_previo", "uid_previo", "escritura", "url_escrita", "uid_verificacion", "url_leida", "resultado", "motivos", "notas"];

/** Exporta el registro de laboratorio a CSV (UTF-8 con BOM, CRLF). */
export function logToCsv(entries, environment) {
  if (environment !== "SIMULACIÓN" && environment !== "HARDWARE REAL") throw new Error("Entorno del registro no indicado.");
  if (entries.some(e => e.environment !== environment)) throw new Error("El registro mezcla entornos: se exporta por separado.");
  const rows = entries.map(e => [e.id, e.at, e.environment, e.label ?? "", e.publicCode ?? "", e.source ?? "", e.mode ?? "",
    e.preState ?? "", e.preSerial ?? "", e.writeStatus ?? "", e.writtenUrl ?? "", e.postSerial ?? "", e.readUrl ?? "",
    e.result, (e.reasons ?? []).join(" | "), (e.notes ?? []).join(" | ")].map(csvCell).join(","));
  const warn = environment === "SIMULACIÓN" ? "SIMULACIÓN — ningún resultado de este archivo proviene de hardware real" : "HARDWARE REAL — lecturas Web NFC de un teléfono físico";
  return `\uFEFF${[`# ${LAB_MARK} · identidades ficticias`, `# Entorno: ${warn}`, LOG_COLUMNS.join(","), ...rows].join("\r\n")}\r\n`;
}

/** Registro de una operación interrumpida (p. ej., recarga de la página a mitad de la secuencia). */
export function interruptedEntry(saved, now, environment) {
  return {
    id: `${saved.id}-INT`, at: now, environment, label: saved.label, publicCode: saved.publicCode, source: saved.source, mode: saved.mode,
    preState: saved.preState ?? "", preSerial: saved.preSerial ?? "", writeStatus: saved.writeStatus ?? "desconocido",
    writtenUrl: saved.writtenUrl ?? "", postSerial: "", readUrl: "", result: "INTERRUMPIDO",
    reasons: [`Operación interrumpida en el paso «${saved.step}». El chip queda en estado desconocido: repetir la lectura previa y la verificación completa.`],
    notes: [],
  };
}
