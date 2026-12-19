// SmartNFC Core · P2a. Manifiesto público de fabricación de un lote SmartNFC Pet.
//
// Módulo puro (navegador y Node): sin base de datos, sin red, sin `node:` y sin Prisma. Solo procesa el CSV PÚBLICO
// que exporta /superadmin/mascotas ("CSV público") y rechaza cualquier archivo con códigos privados.
//
// El manifiesto fija, de forma definitiva, la correspondencia entre:
//   referencia del lote · número de fabricación · código público · URL QR · URL NFC.
// La numeración inicial se asigna una sola vez (orden ordinal del código público, igual al orden del CSV público).
// Desde ese momento la fuente de verdad es el manifiesto aprobado: al reutilizarlo nunca se recalcula la numeración.
// P1 importará esta correspondencia exacta tras verificar su huella SHA-256.
import { NTAG213_USER_BYTES, PET_COMMERCIAL_ORIGIN, ndefUriTlvBytes } from "../pet/preview-config.mjs";

export const MANIFEST_FORMAT = "smartnfc.production-manifest";
export const MANIFEST_VERSION = 1;
export const MANIFEST_PRODUCT = "PET_TAG";
/** Regla con la que se asignó la numeración inicial (informativa; forma parte de la huella). */
export const MANIFEST_NUMBERING = "publicCode-ordinal-asc";

// Mismas reglas que lib/pet/codes.ts (que usa node:crypto y no puede cargarse en el navegador). La prueba
// scripts/tests/production-manifest.test.ts verifica que ambas definiciones coincidan.
export const PET_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTWXYZ23456789";
export const PET_PUBLIC_CODE_LENGTH = 27;
/** Máximo de chapitas por lote que admite createTagBatchWithId (lib/pet/repo.ts). */
export const MAX_UNITS = 5000;
export const MAX_FILE_BYTES = 2 * 1024 * 1024;

export const PET_CSV_HEADER = ["lote", "identificacion", "codigo_publico", "url_nfc", "url_qr", "estado", "tipo"] as const;
const PET_STATUSES = new Set(["UNASSIGNED", "ACTIVE", "SUSPENDED", "REPLACED", "RETIRED"]);
// Referencia comercial: PET-COM-AAAAMMDD-XXXXXX (batchRef en lib/pet/inventory.ts).
const COMMERCIAL_REF = /^PET-COM-(\d{4})(\d{2})(\d{2})-[A-Z0-9]{6}$/;

export const petQrUrl = (code: string) => `${PET_COMMERCIAL_ORIGIN}/pet/${code}?s=qr`;
export const petNfcUrl = (code: string) => `${PET_COMMERCIAL_ORIGIN}/pet/${code}?s=nfc`;

export const isPetPublicCode = (code: string) =>
  code.length === PET_PUBLIC_CODE_LENGTH && [...code].every(c => PET_CODE_ALPHABET.includes(c));

export function isCommercialRef(ref: string) {
  const m = COMMERCIAL_REF.exec(ref);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Comparación ordinal (por punto de código), independiente del idioma y del navegador. */
export const ordinal = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Ancho del número de fabricación: 4 dígitos como mínimo (0001…). */
export const serialWidth = (count: number) => Math.max(4, String(count).length);
export const unitLabel = (ref: string, serial: number, width: number) => `${ref}-${String(serial).padStart(width, "0")}`;

export type Issue = { line?: number; message: string };

// ─── CSV público ────────────────────────────────────────────────────────

export type PublicCsvRow = { line: number; publicCode: string; qrUrl: string; nfcUrl: string; status: string };
export type PublicCsv = { ref: string; label: string; rows: PublicCsvRow[]; statusCounts: Record<string, number> };
export type Parsed<T> = { ok: true; value: T; warnings: Issue[] } | { ok: false; errors: Issue[]; warnings: Issue[] };

/** Divide un CSV RFC 4180 (comillas dobles, separador coma, CRLF o LF). Devuelve filas con su número de línea. */
export function splitCsv(text: string): { line: number; cells: string[] }[] | { error: string } {
  const out: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, line = 1, rowLine = 1, i = 0, cellStarted = false;
  const endRow = () => { cells.push(cell); out.push({ line: rowLine, cells }); cells = []; cell = ""; cellStarted = false; };
  while (i < text.length) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i += 2; continue; }
        quoted = false; i++; continue;
      }
      if (c === "\n") line++;
      cell += c; i++; continue;
    }
    if (c === '"' && !cellStarted && cell === "") { quoted = true; cellStarted = true; i++; continue; }
    if (c === '"') return { error: `Comilla inesperada en la línea ${line}.` };
    if (c === ",") { cells.push(cell); cell = ""; cellStarted = false; i++; continue; }
    if (c === "\r" && text[i + 1] === "\n") { endRow(); i += 2; line++; rowLine = line; continue; }
    if (c === "\n" || c === "\r") { endRow(); i++; line++; rowLine = line; continue; }
    cell += c; cellStarted = true; i++;
  }
  if (quoted) return { error: "Comillas sin cerrar al final del archivo." };
  if (cell !== "" || cells.length) endRow();
  return out;
}

/** ¿El texto parece un archivo de códigos PRIVADOS? Se rechaza sin procesarlo ni conservarlo. */
export function looksPrivate(text: string) {
  return /codigo_privado|c[oó]digos privados de activaci[oó]n|CONFIDENCIAL/i.test(text.slice(0, 4096));
}
export const PRIVATE_FILE_ERROR = "El archivo contiene códigos privados de activación. No se procesa: usa solo el CSV público del lote.";

/** Valida el CSV público de un lote Pet comercial. No modifica ni ordena nada: solo lee y valida. */
export function parsePetPublicCsv(input: string, opts: { expectedCount?: number } = {}): Parsed<PublicCsv> {
  const errors: Issue[] = [], warnings: Issue[] = [];
  const fail = (message: string, line?: number) => ({ ok: false as const, errors: [...errors, { line, message }], warnings });
  if (input.length > MAX_FILE_BYTES) return fail("El archivo supera 2 MB.");
  if (looksPrivate(input)) return fail(PRIVATE_FILE_ERROR);
  const text = input.replace(/^﻿/, "");
  const split = splitCsv(text);
  if ("error" in split) return fail(`CSV mal formado: ${split.error}`);
  const data = split.filter(r => !(r.cells.length === 1 && r.cells[0].trim() === "") && !r.cells[0].startsWith("#"));
  if (!data.length) return fail("El archivo no contiene datos.");
  const [header, ...rows] = data;
  if (header.cells.join(",") !== PET_CSV_HEADER.join(",")) {
    return fail(`Encabezado inesperado. Se esperaba: ${PET_CSV_HEADER.join(",")}.`, header.line);
  }
  if (!rows.length) return fail("El archivo no contiene unidades.");
  if (rows.length > MAX_UNITS) return fail(`El lote supera el máximo de ${MAX_UNITS} unidades.`);

  const ref = rows[0].cells[0] ?? "", label = rows[0].cells[1] ?? "";
  if (/^PET-LAB-/.test(ref)) return fail("Lote de laboratorio (PET-LAB): no es válido para fabricación comercial.", rows[0].line);
  if (!isCommercialRef(ref)) return fail(`Referencia de lote inválida: «${ref.slice(0, 40)}». Formato esperado PET-COM-AAAAMMDD-XXXXXX.`, rows[0].line);

  const seen = new Map<string, number>();
  const out: PublicCsvRow[] = [];
  const statusCounts: Record<string, number> = {};
  for (const r of rows) {
    const push = (message: string) => { if (errors.length < 200) errors.push({ line: r.line, message }); };
    if (r.cells.length !== PET_CSV_HEADER.length) { push(`Se esperaban ${PET_CSV_HEADER.length} columnas y hay ${r.cells.length}.`); continue; }
    const [lote, ident, code, nfc, qr, status, kind] = r.cells;
    if (lote !== ref) push(`La fila pertenece a otro lote (${lote.slice(0, 40)}).`);
    if (ident !== label) push("La identificación del lote no coincide con la primera fila.");
    if (kind !== "COMMERCIAL") push(`Tipo «${kind.slice(0, 20)}» no válido: se espera COMMERCIAL.`);
    if (!PET_STATUSES.has(status)) push(`Estado desconocido «${status.slice(0, 20)}».`);
    else statusCounts[status] = (statusCounts[status] ?? 0) + 1;
    if (!isPetPublicCode(code)) { push(`Código público inválido «${code.slice(0, 40)}».`); continue; }
    const prev = seen.get(code);
    if (prev !== undefined) push(`Código duplicado (también en la línea ${prev}).`);
    else seen.set(code, r.line);
    for (const [name, value, expected] of [["url_qr", qr, petQrUrl(code)], ["url_nfc", nfc, petNfcUrl(code)]] as const) {
      if (value === expected) continue;
      let host = "";
      try { host = new URL(value).host; } catch { /* URL inválida */ }
      push(!host ? `${name} no es una URL válida.`
        : host !== new URL(PET_COMMERCIAL_ORIGIN).host ? `${name} apunta a un dominio no autorizado (${host.slice(0, 60)}).`
        : `${name} no corresponde al código público de la fila.`);
    }
    out.push({ line: r.line, publicCode: code, qrUrl: qr, nfcUrl: nfc, status });
  }
  if (opts.expectedCount !== undefined && rows.length !== opts.expectedCount) {
    errors.push({ message: `El archivo tiene ${rows.length} unidades y se esperaban ${opts.expectedCount}.` });
  }
  if (errors.length) return { ok: false, errors, warnings };
  const ndef = Math.max(...out.map(r => ndefUriTlvBytes(r.nfcUrl)));
  if (ndef > NTAG213_USER_BYTES) return fail(`La URL NFC ocupa ${ndef} bytes NDEF y no cabe en NTAG213.`);
  const notReady = rows.length - (statusCounts.UNASSIGNED ?? 0);
  if (notReady) warnings.push({ message: `${notReady} unidades no están «sin asignar» (UNASSIGNED). Revisa antes de fabricarlas.` });
  return { ok: true, value: { ref, label, rows: out, statusCounts }, warnings };
}

// ─── Manifiesto ─────────────────────────────────────────────────────────

export type ManifestUnit = { serial: number; label: string; publicCode: string; qrUrl: string; nfcUrl: string };
export type Manifest = {
  format: typeof MANIFEST_FORMAT; version: typeof MANIFEST_VERSION; product: typeof MANIFEST_PRODUCT;
  batch: { ref: string; label: string; kind: "COMMERCIAL" }; origin: string; numbering: string;
  unitCount: number; units: ManifestUnit[]; sha256: string;
};

/** Texto canónico sobre el que se calcula la huella. Cualquier cambio en la correspondencia la altera. */
export function canonicalText(m: Omit<Manifest, "sha256">) {
  const head = [`${m.format}/${m.version}`, `product=${m.product}`, `batch=${m.batch.ref}`, `label=${JSON.stringify(m.batch.label)}`,
    `kind=${m.batch.kind}`, `origin=${m.origin}`, `numbering=${m.numbering}`, `units=${m.unitCount}`];
  return [...head, ...m.units.map(u => `${u.serial}\t${u.label}\t${u.publicCode}\t${u.qrUrl}\t${u.nfcUrl}`)].join("\n") + "\n";
}

export async function sha256Hex(text: string) {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, "0")).join("");
}

/** Crea el manifiesto inicial: numera 1…N por orden ordinal del código público (igual al CSV público del lote). */
export async function createManifest(csv: PublicCsv): Promise<Manifest> {
  const sorted = [...csv.rows].sort((a, b) => ordinal(a.publicCode, b.publicCode));
  return manifestFromSerials({ ref: csv.ref, label: csv.label, units: sorted.map((r, i) => ({ serial: i + 1, publicCode: r.publicCode })) });
}

/**
 * Construye el manifiesto a partir de una numeración YA FIJADA (serial → código público), sin renumerar.
 * Lo usan la creación inicial y P1 al regenerarlo desde la base con los datos congelados del lote.
 */
export async function manifestFromSerials(input: { ref: string; label: string; units: { serial: number; publicCode: string }[];
  origin?: string; numbering?: string; version?: number }): Promise<Manifest> {
  const origin = input.origin ?? PET_COMMERCIAL_ORIGIN, numbering = input.numbering ?? MANIFEST_NUMBERING;
  if ((input.version ?? MANIFEST_VERSION) !== MANIFEST_VERSION) throw new Error("Versión de manifiesto no soportada.");
  const units = [...input.units].sort((a, b) => a.serial - b.serial);
  if (units.some((u, i) => u.serial !== i + 1)) throw new Error("La numeración debe ser 1…N sin huecos ni duplicados.");
  const width = serialWidth(units.length);
  const body: Omit<Manifest, "sha256"> = {
    format: MANIFEST_FORMAT, version: MANIFEST_VERSION, product: MANIFEST_PRODUCT,
    batch: { ref: input.ref, label: input.label, kind: "COMMERCIAL" as const }, origin, numbering,
    unitCount: units.length,
    units: units.map(u => ({ serial: u.serial, label: unitLabel(input.ref, u.serial, width), publicCode: u.publicCode,
      qrUrl: `${origin}/pet/${u.publicCode}?s=qr`, nfcUrl: `${origin}/pet/${u.publicCode}?s=nfc` })),
  };
  return { ...body, sha256: await sha256Hex(canonicalText(body)) };
}

/** Serialización determinista (orden fijo de claves, LF, sin fecha): el mismo manifiesto produce los mismos bytes. */
export function serializeManifest(m: Manifest) {
  const units = m.units.map(u => `    ${JSON.stringify({ serial: u.serial, label: u.label, publicCode: u.publicCode, qrUrl: u.qrUrl, nfcUrl: u.nfcUrl })}`).join(",\n");
  return `{\n  "format": ${JSON.stringify(m.format)},\n  "version": ${m.version},\n  "product": ${JSON.stringify(m.product)},\n` +
    `  "batch": ${JSON.stringify({ ref: m.batch.ref, label: m.batch.label, kind: m.batch.kind })},\n  "origin": ${JSON.stringify(m.origin)},\n` +
    `  "numbering": ${JSON.stringify(m.numbering)},\n  "unitCount": ${m.unitCount},\n  "units": [\n${units}\n  ],\n  "sha256": ${JSON.stringify(m.sha256)}\n}\n`;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Lee y verifica un manifiesto existente: estructura, reglas Pet, numeración 1…N sin duplicados ni huecos y huella.
 * Si se indica `approvedSha256` (la huella registrada al aprobar la fabricación), también debe coincidir.
 * Nunca renumera: devuelve exactamente la correspondencia del archivo.
 */
export async function parseManifest(input: string, opts: { approvedSha256?: string } = {}): Promise<Parsed<Manifest>> {
  const errors: Issue[] = [], warnings: Issue[] = [];
  const fail = (message: string) => ({ ok: false as const, errors: [...errors, { message }], warnings });
  if (input.length > MAX_FILE_BYTES * 2) return fail("El manifiesto supera el tamaño permitido.");
  if (looksPrivate(input)) return fail(PRIVATE_FILE_ERROR);
  let raw: unknown;
  try { raw = JSON.parse(input.replace(/^﻿/, "")); } catch { return fail("El manifiesto no es un JSON válido."); }
  if (!isObj(raw) || raw.format !== MANIFEST_FORMAT) return fail("No es un manifiesto de fabricación SmartNFC.");
  if (raw.version !== MANIFEST_VERSION) return fail(`Versión de manifiesto no soportada (${String(raw.version).slice(0, 10)}).`);
  if (raw.product !== MANIFEST_PRODUCT) return fail("El manifiesto no corresponde a SmartNFC Pet.");
  if (raw.origin !== PET_COMMERCIAL_ORIGIN) return fail("El manifiesto declara un dominio no autorizado.");
  if (raw.numbering !== MANIFEST_NUMBERING) return fail("Regla de numeración desconocida.");
  const batch = raw.batch;
  if (!isObj(batch) || typeof batch.ref !== "string" || typeof batch.label !== "string" || batch.kind !== "COMMERCIAL") return fail("Datos del lote inválidos.");
  if (!isCommercialRef(batch.ref)) return fail("Referencia de lote inválida.");
  if (!Array.isArray(raw.units) || !raw.units.length) return fail("El manifiesto no contiene unidades.");
  if (raw.units.length > MAX_UNITS) return fail(`El manifiesto supera ${MAX_UNITS} unidades.`);
  if (raw.unitCount !== raw.units.length) return fail("unitCount no coincide con la cantidad de unidades.");
  if (typeof raw.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(raw.sha256)) return fail("Huella SHA-256 ausente o inválida.");

  const rawUnits: unknown[] = raw.units;
  const width = serialWidth(rawUnits.length);
  const serials = new Map<number, number>(), codes = new Map<string, number>();
  const units: ManifestUnit[] = [];
  rawUnits.forEach((u, i) => {
    const push = (message: string) => { if (errors.length < 200) errors.push({ message: `Unidad ${i + 1}: ${message}` }); };
    if (!isObj(u)) return push("formato inválido.");
    const { serial, label, publicCode, qrUrl, nfcUrl } = u;
    if (!Number.isSafeInteger(serial) || (serial as number) < 1 || (serial as number) > rawUnits.length) return push("número de fabricación fuera de rango.");
    if (serials.has(serial as number)) push(`número de fabricación ${serial} duplicado.`); else serials.set(serial as number, i);
    if (typeof publicCode !== "string" || !isPetPublicCode(publicCode)) return push("código público inválido.");
    if (codes.has(publicCode)) push("código público duplicado."); else codes.set(publicCode, i);
    if (qrUrl !== petQrUrl(publicCode)) push("URL QR no corresponde al código público o usa un dominio no autorizado.");
    if (nfcUrl !== petNfcUrl(publicCode)) push("URL NFC no corresponde al código público o usa un dominio no autorizado.");
    if (label !== unitLabel(batch.ref as string, serial as number, width)) push("etiqueta de unidad inconsistente.");
    units.push({ serial: serial as number, label: label as string, publicCode, qrUrl: qrUrl as string, nfcUrl: nfcUrl as string });
  });
  if (errors.length) return { ok: false, errors, warnings };
  if (units.some((u, i) => u.serial !== i + 1)) return fail("Las unidades deben listarse en orden de fabricación 1…N.");

  const body = { format: MANIFEST_FORMAT, version: MANIFEST_VERSION, product: MANIFEST_PRODUCT,
    batch: { ref: batch.ref as string, label: batch.label as string, kind: "COMMERCIAL" as const }, origin: PET_COMMERCIAL_ORIGIN,
    numbering: MANIFEST_NUMBERING, unitCount: units.length, units } as const;
  const sha = await sha256Hex(canonicalText(body));
  if (sha !== raw.sha256) return fail("La huella SHA-256 no coincide: el manifiesto fue alterado.");
  const approved = opts.approvedSha256?.trim().toLowerCase();
  if (approved && approved !== sha) return fail("La huella no coincide con la huella aprobada para fabricación.");
  if (!approved) warnings.push({ message: "Compara la huella con la registrada al aprobar la fabricación." });
  return { ok: true, value: { ...body, sha256: sha }, warnings };
}

/**
 * Contrasta un manifiesto aprobado con el CSV público actual del mismo lote: mismos códigos, mismas URL, ni uno más
 * ni uno menos. La numeración sale SIEMPRE del manifiesto.
 */
export function crossCheck(m: Manifest, csv: PublicCsv): Issue[] {
  const issues: Issue[] = [];
  if (m.batch.ref !== csv.ref) return [{ message: `El CSV es del lote ${csv.ref} y el manifiesto del lote ${m.batch.ref}.` }];
  if (m.batch.label !== csv.label) issues.push({ message: "La identificación del lote difiere entre el CSV y el manifiesto." });
  const inCsv = new Map(csv.rows.map(r => [r.publicCode, r]));
  for (const u of m.units) {
    const r = inCsv.get(u.publicCode);
    if (!r) issues.push({ message: `La unidad ${u.label} no está en el CSV.` });
    else if (r.qrUrl !== u.qrUrl || r.nfcUrl !== u.nfcUrl) issues.push({ message: `Las URL de ${u.label} difieren del CSV.` });
    inCsv.delete(u.publicCode);
  }
  for (const r of inCsv.values()) issues.push({ line: r.line, message: "Código del CSV ausente en el manifiesto." });
  return issues.slice(0, 200);
}
