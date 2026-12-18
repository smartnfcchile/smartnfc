// SmartNFC Core · P2b. Orden de fabricación por SKU, congelada y verificable.
//
// Módulo puro (navegador y Node): sin base de datos, sin red y sin `node:`. Recibe una «instantánea» del lote leída
// por el servidor (identidades, numeración permanente, SKU asignado, estado de origen y especificaciones del SKU) y:
//  - evalúa la elegibilidad de las unidades seleccionadas, con el motivo de cada exclusión;
//  - emite una orden congelada (JSON determinista con su propia huella SHA-256, independiente de la del manifiesto);
//  - verifica una orden previamente aprobada (estructura, huella interna y huella aprobada externa) y la contrasta
//    con el estado actual del lote, sin actualizarla nunca en silencio;
//  - produce el CSV público de producción.
// Nunca renumera: cada unidad conserva el número de fabricación del manifiesto aprobado.
// La orden solo contiene datos públicos: nunca códigos privados de activación ni datos personales.
// Este módulo no guarda nada: la emisión persistente está en orders.ts (docs/CORE_E1_7_PRODUCTION_ORDERS.md).
import { PET_COMMERCIAL_ORIGIN } from "../pet/preview-config.mjs";
import {
  MANIFEST_VERSION, PRIVATE_FILE_ERROR, isCommercialRef, isPetPublicCode, looksPrivate, petNfcUrl, petQrUrl, serialWidth,
  sha256Hex, unitLabel, type Issue, type ManifestUnit,
} from "./pet-manifest";
import { DEFAULT_OPTIONS, LIMITS, computeUnitsLayout, type PageFormat, type SheetOptions } from "./qr-sheet";

export const ORDER_FORMAT = "smartnfc.manufacturing-order";
export const ORDER_VERSION = 1;
export const MAX_ORDER_BYTES = 8 * 1024 * 1024;
export const DEMO_MARK = "DEMO — NO FABRICAR";
/** Tamaño de QR propuesto por defecto. NO es un mínimo validado: se fija tras las pruebas físicas con el fabricante. */
export const DEFAULT_QR_MM = 20;
const SKU_RE = /^[A-Z0-9][A-Z0-9-]{1,38}[A-Z0-9]$/;
const SHA_RE = /^[0-9a-f]{64}$/;

// ─── Instantánea del lote (la produce el servidor) ─────────────────────────────────────────────────────────

export type SkuSpec = {
  id: string; sku: string; name: string; line: string; widthMm: number | null; heightMm: number | null;
  material: string | null; chipModel: string | null; specStatus: "REFERENCE" | "CONFIRMED"; active: boolean;
};
export type SnapshotUnit = { serial: number; publicCode: string; skuId: string | null; productionStatus: string; sourceStatus: string };
export type OrderSnapshot = {
  /** true fuera de producción: toda orden emitida aquí es ficticia y se marca «DEMO — NO FABRICAR». */
  demo: boolean;
  batch: { id: string; ref: string; label: string; line: string; unitCount: number; manifestSha256: string; manifestVersion: number; origin: string;
    /** La regeneración del manifiesto desde la base coincide con la huella aprobada. */
    manifestMatches: boolean };
  skus: SkuSpec[];
  units: SnapshotUnit[];
};

// ─── Utilidades ────────────────────────────────────────────────────────────────────────────────────────────

/** Comprime números de fabricación en rangos legibles: [1,2,3,7] → "1-3, 7". */
export function compressSerials(serials: number[]) {
  const s = [...new Set(serials)].sort((a, b) => a - b), out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const start = s[i];
    while (i + 1 < s.length && s[i + 1] === s[i] + 1) i++;
    out.push(start === s[i] ? String(start) : `${start}-${s[i]}`);
  }
  return out.join(", ");
}

/** Interpreta «1-20, 35, 40-45». Informa los números repetidos (se consideran una sola vez). */
export function parseSerialList(text: string, unitCount: number): { serials: number[]; duplicates: number[]; errors: string[] } {
  const seen = new Set<number>(), dup = new Set<number>(), errors: string[] = [];
  for (const raw of String(text ?? "").split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d{1,6})(?:-(\d{1,6}))?$/.exec(raw);
    if (!m) { errors.push(`«${raw.slice(0, 20)}» no es un número ni un rango (ej.: 1-20, 35).`); continue; }
    const a = Number(m[1]), b = m[2] === undefined ? a : Number(m[2]);
    if (a < 1 || b < a || b > unitCount) { errors.push(`«${raw}» está fuera del lote (1–${unitCount}) o invertido.`); continue; }
    if (b - a >= 5000) { errors.push(`«${raw}» es demasiado amplio.`); continue; }
    for (let s = a; s <= b; s++) { if (seen.has(s)) dup.add(s); else seen.add(s); }
  }
  return { serials: [...seen].sort((x, y) => x - y), duplicates: [...dup].sort((x, y) => x - y), errors };
}

const num = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
const fmtMm = (v: number) => String(num(v)).replace(".", ",");
export const dimensionsText = (s: { widthMm: number | null; heightMm: number | null }) =>
  s.widthMm === null || s.heightMm === null ? "pendiente" : s.widthMm === s.heightMm ? `${fmtMm(s.widthMm)} mm` : `${fmtMm(s.widthMm)} × ${fmtMm(s.heightMm)} mm`;
/**
 * Aviso si el QR con su zona de silencio (cuadrado de `cellMm`) no cabe en la pieza. Con ancho = alto la pieza se trata
 * como REDONDA (todas las chapitas Pet lo son): lo que limita es la DIAGONAL del cuadrado, no su lado. El máximo informado
 * es geométrico: no descuenta borde, perforación, textos ni tolerancias.
 */
export function pieceFitWarning(qrMm: number, cellMm: number, s: { widthMm: number | null; heightMm: number | null }): string | null {
  if (!s.widthMm) return null;
  const w = s.widthMm, h = s.heightMm ?? w, round = w === h;
  const needed = round ? cellMm * Math.SQRT2 : cellMm, available = Math.min(w, h);
  if (needed <= available) return null;
  const max = Math.floor(qrMm * available / needed * 10) / 10;
  return `El QR de ${fmtMm(qrMm)} mm con su zona de silencio mide ${cellMm.toFixed(1)} mm${round ? ` por lado y ${needed.toFixed(1)} mm en diagonal` : ""}: no cabe en la pieza ${round ? `redonda de Ø ${fmtMm(w)} mm` : `de ${dimensionsText({ widthMm: w, heightMm: h })}`}. `
    + `Máximo geométrico: ${fmtMm(max)} mm, sin descontar borde, perforación, textos ni tolerancias. Validar con el fabricante.`;
}
/** Material y chip: lo que aún no está validado físicamente se declara PENDIENTE, nunca como definitivo. */
export function specText(s: { material: string | null; chipModel: string | null; specStatus: string }) {
  const ref = s.specStatus !== "CONFIRMED";
  const one = (label: string, v: string | null) => `${label}: ${v ? `${v}${ref ? " (referencial)" : ""}` : "pendiente de validación"}`;
  return `${one("Material", s.material)} · ${one("Chip", s.chipModel)}`;
}
export const SPEC_STATUS_TEXT: Record<string, string> = { REFERENCE: "Referencial (pendiente de validación física)", CONFIRMED: "Confirmada" };

// ─── Elegibilidad ──────────────────────────────────────────────────────────────────────────────────────────

export const EXCLUSION = {
  RETIRED: "Retirada en la solución de origen",
  ACTIVATED: "Activada en la solución de origen",
  REPLACED: "Reemplazada en la solución de origen",
  SOURCE_STATUS: "Estado de origen no elegible",
  PRODUCTION_STATUS: "Estado de producción incompatible",
  NO_SKU: "Sin SKU asignado",
  SKU_DISABLED: "SKU deshabilitado",
  SKU_OTHER_LINE: "SKU de otra familia de producto",
} as const;
export type ExclusionReason = keyof typeof EXCLUSION;

/** Motivo por el que una unidad no puede entrar al flujo ordinario de fabricación, o null si es elegible. */
export function exclusionReason(u: SnapshotUnit, skuById: Map<string, SkuSpec>, line: string): ExclusionReason | null {
  if (u.sourceStatus === "RETIRED") return "RETIRED";
  if (u.sourceStatus === "ACTIVE" || u.sourceStatus === "SUSPENDED") return "ACTIVATED";
  if (u.sourceStatus === "REPLACED") return "REPLACED";
  if (u.sourceStatus !== "UNASSIGNED") return "SOURCE_STATUS";
  if (u.productionStatus !== "REGISTERED") return "PRODUCTION_STATUS";
  if (!u.skuId) return "NO_SKU";
  const sku = skuById.get(u.skuId);
  if (!sku || sku.line !== line) return "SKU_OTHER_LINE";
  if (!sku.active) return "SKU_DISABLED";
  return null;
}

export type OrderSelection = { scope: "all" } | { scope: "serials"; serials: number[] };
export type SelectionInput = { selection: OrderSelection; /** Códigos SKU a incluir; vacío = todos. */ skus?: string[] };

export type EligibleUnit = { serial: number; label: string; publicCode: string; sku: string; qrUrl: string; nfcUrl: string };
export type Evaluation = {
  lotTotal: number; lotWithoutSku: number;
  requested: number; duplicates: number[]; unknown: number[];
  /** Códigos SKU del filtro que no existen en la familia del lote: la orden no se emite. */
  unknownSkus: string[];
  /** Unidades dentro del alcance (selección ∩ filtro de SKU). */
  inScope: number;
  eligible: EligibleUnit[];
  excluded: { reason: ExclusionReason; text: string; count: number; serials: string }[];
  excludedCount: number;
  bySku: { sku: string; count: number; serials: string }[];
};

export function evaluateSelection(snap: OrderSnapshot, input: SelectionInput): Evaluation {
  const skuById = new Map(snap.skus.map(s => [s.id, s]));
  const byCode = new Map(snap.skus.map(s => [s.sku, s]));
  const units = [...snap.units].sort((a, b) => a.serial - b.serial);
  const bySerial = new Map(units.map(u => [u.serial, u]));
  let picked: SnapshotUnit[], requested: number, duplicates: number[] = [], unknown: number[] = [];
  if (input.selection.scope === "all") { picked = units; requested = units.length; }
  else {
    const raw = Array.isArray(input.selection.serials) ? input.selection.serials.map(Number) : [];
    requested = raw.length;
    const seen = new Set<number>(), dup = new Set<number>();
    for (const s of raw) { if (seen.has(s)) dup.add(s); else seen.add(s); }
    duplicates = [...dup].sort((a, b) => a - b);
    unknown = [...seen].filter(s => !bySerial.has(s)).sort((a, b) => a - b);
    picked = [...seen].filter(s => bySerial.has(s)).sort((a, b) => a - b).map(s => bySerial.get(s)!);
  }
  // Un filtro con SKU desconocidos NUNCA equivale a «sin filtro»: se informa y la orden no se emite (buildOrder).
  // Mientras haya códigos desconocidos el alcance queda vacío, para no ampliar la selección por error.
  const requestedSkus = [...new Set((input.skus ?? []).map(c => String(c)))];
  const unknownSkus = requestedSkus.filter(c => !byCode.has(c)).sort();
  const filter = new Set(requestedSkus);
  const inScope = unknownSkus.length ? [] : filter.size ? picked.filter(u => u.skuId && filter.has(skuById.get(u.skuId)?.sku ?? "")) : picked;
  const width = serialWidth(snap.batch.unitCount);
  const eligible: EligibleUnit[] = [], excl = new Map<ExclusionReason, number[]>();
  for (const u of inScope) {
    const reason = exclusionReason(u, skuById, snap.batch.line);
    if (reason) { excl.set(reason, [...(excl.get(reason) ?? []), u.serial]); continue; }
    eligible.push({ serial: u.serial, label: unitLabel(snap.batch.ref, u.serial, width), publicCode: u.publicCode, sku: skuById.get(u.skuId!)!.sku,
      qrUrl: `${snap.batch.origin}/pet/${u.publicCode}?s=qr`, nfcUrl: `${snap.batch.origin}/pet/${u.publicCode}?s=nfc` });
  }
  const groups = new Map<string, number[]>();
  for (const u of eligible) groups.set(u.sku, [...(groups.get(u.sku) ?? []), u.serial]);
  return {
    lotTotal: units.length, lotWithoutSku: units.filter(u => !u.skuId).length,
    requested, duplicates, unknown, unknownSkus, inScope: inScope.length, eligible,
    excluded: (Object.keys(EXCLUSION) as ExclusionReason[]).filter(r => excl.has(r))
      .map(r => ({ reason: r, text: EXCLUSION[r], count: excl.get(r)!.length, serials: compressSerials(excl.get(r)!) })),
    excludedCount: [...excl.values()].reduce((n, l) => n + l.length, 0),
    bySku: [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([sku, list]) => ({ sku, count: list.length, serials: compressSerials(list) })),
  };
}

// ─── Orden congelada ───────────────────────────────────────────────────────────────────────────────────────

export type PrintConfig = Pick<SheetOptions, "format" | "orientation" | "quietModules" | "gapMm" | "marginMm" | "labelPt"> & {
  customWidthMm: number | null; customHeightMm: number | null;
};
export const DEFAULT_PRINT: PrintConfig = {
  format: DEFAULT_OPTIONS.format, orientation: DEFAULT_OPTIONS.orientation, customWidthMm: null, customHeightMm: null,
  quietModules: DEFAULT_OPTIONS.quietModules, gapMm: DEFAULT_OPTIONS.gapMm, marginMm: DEFAULT_OPTIONS.marginMm, labelPt: DEFAULT_OPTIONS.labelPt,
};

export type OrderSku = {
  sku: string; name: string; widthMm: number | null; heightMm: number | null; material: string | null; chipModel: string | null;
  specStatus: "REFERENCE" | "CONFIRMED"; qrMm: number; quantity: number; serials: string;
};
export type OrderUnit = { serial: number; label: string; publicCode: string; sku: string; qrUrl: string; nfcUrl: string };
export type ManufacturingOrder = {
  format: typeof ORDER_FORMAT; version: typeof ORDER_VERSION;
  orderId: string; revision: number; issuedAt: string; demo: boolean; manufacturer: string | null; notes: string | null;
  batch: { ref: string; label: string; line: string; unitCount: number; manifestSha256: string; manifestVersion: number; origin: string };
  print: PrintConfig;
  skus: OrderSku[];
  /** Agrupadas por SKU (en el orden de `skus`) y, dentro de cada SKU, por número de fabricación ascendente. */
  units: OrderUnit[];
  totalUnits: number;
  sha256: string;
};

export const sheetOptionsFor = (print: PrintConfig, qrMm: number): SheetOptions => ({
  format: print.format, orientation: print.orientation, qrMm, quietModules: print.quietModules, gapMm: print.gapMm,
  marginMm: print.marginMm, labelPt: print.labelPt,
  ...(print.format === "CUSTOM" ? { customWidthMm: print.customWidthMm ?? 0, customHeightMm: print.customHeightMm ?? 0 } : {}),
});
export const asManifestUnit = (u: OrderUnit | EligibleUnit): ManifestUnit => ({ serial: u.serial, label: u.label, publicCode: u.publicCode, qrUrl: u.qrUrl, nfcUrl: u.nfcUrl });

/** Distribución de páginas y avisos por SKU (vista previa y validación antes de emitir). */
export function planSections(units: (OrderUnit | EligibleUnit)[], print: PrintConfig, qrMmBySku: Record<string, number>, specs: Map<string, { widthMm: number | null; heightMm: number | null }>) {
  const bySku = new Map<string, (OrderUnit | EligibleUnit)[]>();
  for (const u of units) bySku.set(u.sku, [...(bySku.get(u.sku) ?? []), u]);
  return [...bySku].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([sku, list]) => {
    const qrMm = qrMmBySku[sku] ?? DEFAULT_QR_MM;
    const sorted = [...list].sort((a, b) => a.serial - b.serial);
    const res = computeUnitsLayout(sorted.map(asManifestUnit), sheetOptionsFor(print, qrMm));
    const warnings = res.ok ? [...res.warnings] : [];
    const spec = specs.get(sku);
    const fit = res.ok && spec ? pieceFitWarning(qrMm, res.layout.cellWidthMm, spec) : null;
    if (fit) warnings.push(fit);
    return { sku, qrMm, units: sorted, layout: res.ok ? res.layout : null, errors: res.ok ? [] : res.errors, warnings };
  });
}

const compactUtc = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
export const orderIdFor = (ref: string, issuedAt: string, revision: number) => `OF-${ref}-${compactUtc(issuedAt)}-R${revision}`;

export type OrderInput = {
  snapshot: OrderSnapshot; selection: SelectionInput; print: PrintConfig; qrMmBySku: Record<string, number>;
  issuedAt: string; revision?: number; manufacturer?: string | null; notes?: string | null;
};

export class OrderError extends Error { constructor(message: string, readonly issues: Issue[] = []) { super(message); } }

const cleanText = (v: string | null | undefined, max: number) => {
  const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
/** Fecha ISO UTC exacta (con milisegundos). Nunca lanza: una fecha imposible devuelve false. */
const isIso = (s: unknown) => {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(s)) return false;
  const t = Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString() === s;
};
const validRevision = (r: unknown): r is number => Number.isInteger(r) && (r as number) >= 1 && (r as number) <= 99;

const inR = (v: unknown, min: number, max: number) => typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
function validatePrint(p: PrintConfig, issues: Issue[]) {
  if (!["A4", "A3", "CUSTOM"].includes(p.format as string)) issues.push({ message: "Formato de página desconocido." });
  if (!["portrait", "landscape"].includes(p.orientation)) issues.push({ message: "Orientación desconocida." });
  if (p.format === "CUSTOM" && (!inR(p.customWidthMm, LIMITS.minPageMm, LIMITS.maxPageMm) || !inR(p.customHeightMm, LIMITS.minPageMm, LIMITS.maxPageMm))) issues.push({ message: `La página personalizada requiere ancho y alto entre ${LIMITS.minPageMm} y ${LIMITS.maxPageMm} mm.` });
  if (p.format !== "CUSTOM" && (p.customWidthMm !== null || p.customHeightMm !== null)) issues.push({ message: "Las medidas personalizadas solo aplican al formato CUSTOM." });
  if (!Number.isInteger(p.quietModules) || !inR(p.quietModules, 4, 10)) issues.push({ message: "La zona de silencio debe ser de 4 a 10 módulos." });
  if (!inR(p.gapMm, 0, LIMITS.maxGapMm)) issues.push({ message: `La separación debe estar entre 0 y ${LIMITS.maxGapMm} mm.` });
  if (!inR(p.marginMm, LIMITS.minMarginMm, 100)) issues.push({ message: `El margen debe estar entre ${LIMITS.minMarginMm} y 100 mm.` });
  if (!inR(p.labelPt, LIMITS.minLabelPt, LIMITS.maxLabelPt)) issues.push({ message: `El número debe medir entre ${LIMITS.minLabelPt} y ${LIMITS.maxLabelPt} pt.` });
}

/**
 * Emite una orden congelada a partir de la instantánea. Rechaza (sin emitir nada) si la regeneración del manifiesto
 * no coincide, si no hay unidades elegibles o si la configuración de impresión de algún SKU no es válida.
 */
export async function buildOrder(input: OrderInput): Promise<{ order: ManufacturingOrder; evaluation: Evaluation; warnings: string[] }> {
  const { snapshot: snap } = input;
  if (!snap.batch.manifestMatches) throw new OrderError("La regeneración del manifiesto no coincide con la huella aprobada: no se puede emitir una orden.");
  if (snap.batch.origin !== PET_COMMERCIAL_ORIGIN) throw new OrderError("Dominio del lote no autorizado.");
  if (snap.batch.manifestVersion !== MANIFEST_VERSION) throw new OrderError("Versión de manifiesto no soportada.");
  if (!isIso(input.issuedAt)) throw new OrderError("Fecha de emisión inválida.");
  const revision = input.revision ?? 1;
  if (!validRevision(revision)) throw new OrderError("La revisión debe ser un entero entre 1 y 99.");
  const evaluation = evaluateSelection(snap, input.selection);
  const issues: Issue[] = [];
  if (evaluation.unknown.length) issues.push({ message: `Números que no existen en el lote: ${compressSerials(evaluation.unknown)}.` });
  if (evaluation.unknownSkus.length) issues.push({ message: `SKU desconocidos en el filtro: ${evaluation.unknownSkus.map(c => c.slice(0, 40)).join(", ")}. Corrige el filtro: no se interpreta como «todos».` });
  if (!evaluation.eligible.length) issues.push({ message: "No hay unidades elegibles en la selección." });
  validatePrint(input.print, issues);
  const specs = new Map(snap.skus.map(s => [s.sku, s]));
  const sections = issues.length ? [] : planSections(evaluation.eligible, input.print, input.qrMmBySku, specs);
  for (const s of sections) for (const e of s.errors) issues.push({ message: `${s.sku}: ${e}` });
  if (issues.length) throw new OrderError("La orden no puede emitirse.", issues);

  const skus: OrderSku[] = sections.map(s => {
    const spec = specs.get(s.sku)!;
    return { sku: spec.sku, name: spec.name, widthMm: num(spec.widthMm), heightMm: num(spec.heightMm), material: spec.material, chipModel: spec.chipModel,
      specStatus: spec.specStatus, qrMm: s.qrMm, quantity: s.units.length, serials: compressSerials(s.units.map(u => u.serial)) };
  });
  const units: OrderUnit[] = sections.flatMap(s => s.units.map(u => ({ serial: u.serial, label: u.label, publicCode: u.publicCode, sku: u.sku, qrUrl: u.qrUrl, nfcUrl: u.nfcUrl })));
  const body: Omit<ManufacturingOrder, "sha256"> = {
    format: ORDER_FORMAT, version: ORDER_VERSION, orderId: orderIdFor(snap.batch.ref, input.issuedAt, revision), revision, issuedAt: input.issuedAt,
    demo: snap.demo, manufacturer: cleanText(input.manufacturer, 80), notes: cleanText(input.notes, 600),
    batch: { ref: snap.batch.ref, label: snap.batch.label, line: snap.batch.line, unitCount: snap.batch.unitCount, manifestSha256: snap.batch.manifestSha256,
      manifestVersion: snap.batch.manifestVersion, origin: snap.batch.origin },
    print: { ...input.print }, skus, units, totalUnits: units.length,
  };
  return { order: { ...body, sha256: await sha256Hex(canonicalOrderText(body)) }, evaluation, warnings: sections.flatMap(s => s.warnings.map(w => `${s.sku}: ${w}`)) };
}

/** Texto canónico sobre el que se calcula la huella de la orden. Cualquier cambio de contenido la altera. */
export function canonicalOrderText(o: Omit<ManufacturingOrder, "sha256">) {
  const j = JSON.stringify;
  const p = o.print;
  const head = [`${o.format}/${o.version}`, `order=${o.orderId}`, `revision=${o.revision}`, `issuedAt=${o.issuedAt}`, `demo=${o.demo}`,
    `manufacturer=${j(o.manufacturer)}`, `notes=${j(o.notes)}`, `batch=${o.batch.ref}`, `label=${j(o.batch.label)}`, `line=${o.batch.line}`,
    `unitCount=${o.batch.unitCount}`, `manifestSha256=${o.batch.manifestSha256}`, `manifestVersion=${o.batch.manifestVersion}`, `origin=${o.batch.origin}`,
    `print=${p.format}|${p.orientation}|${p.customWidthMm}|${p.customHeightMm}|${p.quietModules}|${p.gapMm}|${p.marginMm}|${p.labelPt}`,
    `skus=${o.skus.length}`, `units=${o.totalUnits}`];
  const skus = o.skus.map(s => ["sku", s.sku, j(s.name), s.widthMm, s.heightMm, j(s.material), j(s.chipModel), s.specStatus, s.qrMm, s.quantity, s.serials].join("\t"));
  const units = o.units.map(u => [u.serial, u.label, u.publicCode, u.sku, u.qrUrl, u.nfcUrl].join("\t"));
  return [...head, ...skus, ...units].join("\n") + "\n";
}

/** Serialización determinista (orden fijo de claves, LF): la misma orden produce siempre los mismos bytes. */
export function serializeOrder(o: ManufacturingOrder) {
  const j = JSON.stringify;
  const skus = o.skus.map(s => `    ${j({ sku: s.sku, name: s.name, widthMm: s.widthMm, heightMm: s.heightMm, material: s.material, chipModel: s.chipModel, specStatus: s.specStatus, qrMm: s.qrMm, quantity: s.quantity, serials: s.serials })}`).join(",\n");
  const units = o.units.map(u => `    ${j({ serial: u.serial, label: u.label, publicCode: u.publicCode, sku: u.sku, qrUrl: u.qrUrl, nfcUrl: u.nfcUrl })}`).join(",\n");
  const b = o.batch, p = o.print;
  return `{\n  "format": ${j(o.format)},\n  "version": ${o.version},\n  "orderId": ${j(o.orderId)},\n  "revision": ${o.revision},\n` +
    `  "issuedAt": ${j(o.issuedAt)},\n  "demo": ${o.demo},\n  "manufacturer": ${j(o.manufacturer)},\n  "notes": ${j(o.notes)},\n` +
    `  "batch": ${j({ ref: b.ref, label: b.label, line: b.line, unitCount: b.unitCount, manifestSha256: b.manifestSha256, manifestVersion: b.manifestVersion, origin: b.origin })},\n` +
    `  "print": ${j({ format: p.format, orientation: p.orientation, customWidthMm: p.customWidthMm, customHeightMm: p.customHeightMm, quietModules: p.quietModules, gapMm: p.gapMm, marginMm: p.marginMm, labelPt: p.labelPt })},\n` +
    `  "skus": [\n${skus}\n  ],\n  "units": [\n${units}\n  ],\n  "totalUnits": ${o.totalUnits},\n  "sha256": ${j(o.sha256)}\n}\n`;
}

// ─── Verificación de una orden existente ───────────────────────────────────────────────────────────────────

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nullableStr = (v: unknown, max: number) => v === null || (typeof v === "string" && v.length <= max);
const nullableNum = (v: unknown) => v === null || (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 10_000);

export type ParsedOrder = { ok: true; order: ManufacturingOrder } | { ok: false; errors: Issue[] };

/**
 * Lee y verifica una orden: estructura, reglas Pet, numeración, agrupación, cantidades y huella interna. Si se indica
 * `approvedSha256` (registro externo), también debe coincidir. Nunca corrige ni completa la orden.
 */
export async function parseOrder(input: string, opts: { approvedSha256?: string; expectedRef?: string } = {}): Promise<ParsedOrder> {
  const errors: Issue[] = [];
  const fail = (message: string): ParsedOrder => ({ ok: false, errors: [...errors, { message }] });
  if (typeof input !== "string" || input.length > MAX_ORDER_BYTES) return fail("La orden supera el tamaño permitido.");
  if (looksPrivate(input)) return fail(PRIVATE_FILE_ERROR);
  let raw: unknown;
  try { raw = JSON.parse(input.replace(/^﻿/, "")); } catch { return fail("La orden no es un JSON válido."); }
  if (!isObj(raw) || raw.format !== ORDER_FORMAT) return fail("No es una orden de fabricación SmartNFC.");
  if (raw.version !== ORDER_VERSION) return fail(`Versión de orden no soportada (${String(raw.version).slice(0, 10)}).`);
  const { batch, print } = raw;
  if (!isObj(batch) || typeof batch.ref !== "string" || !isCommercialRef(batch.ref) || typeof batch.label !== "string" || batch.line !== "PET"
    || !Number.isSafeInteger(batch.unitCount) || (batch.unitCount as number) < 1 || typeof batch.manifestSha256 !== "string" || !SHA_RE.test(batch.manifestSha256)
    || batch.manifestVersion !== MANIFEST_VERSION) return fail("Datos del lote inválidos.");
  if (batch.origin !== PET_COMMERCIAL_ORIGIN) return fail("La orden declara un dominio no autorizado.");
  if (opts.expectedRef !== undefined && batch.ref !== opts.expectedRef) return fail(`La orden pertenece al lote ${batch.ref}, no a ${opts.expectedRef}.`);
  if (!validRevision(raw.revision)) return fail("Revisión de la orden fuera del rango 1–99.");
  if (!isIso(raw.issuedAt)) return fail("Fecha de emisión de la orden inválida.");
  if (typeof raw.orderId !== "string" || raw.orderId !== orderIdFor(batch.ref, raw.issuedAt as string, raw.revision)) return fail("El identificador de la orden no corresponde a su lote, fecha y revisión.");
  if (typeof raw.demo !== "boolean" || !nullableStr(raw.manufacturer, 80) || !nullableStr(raw.notes, 600)) return fail("Metadatos de la orden inválidos.");
  if (!isObj(print)) return fail("Configuración de impresión ausente.");
  const pc: PrintConfig = { format: print.format as PageFormat, orientation: print.orientation as "portrait" | "landscape",
    customWidthMm: print.customWidthMm as number | null, customHeightMm: print.customHeightMm as number | null,
    quietModules: print.quietModules as number, gapMm: print.gapMm as number, marginMm: print.marginMm as number, labelPt: print.labelPt as number };
  validatePrint(pc, errors);
  if (errors.length) return { ok: false, errors };
  if (!Array.isArray(raw.skus) || !raw.skus.length || !Array.isArray(raw.units) || !raw.units.length) return fail("La orden no contiene modelos o unidades.");
  if (raw.totalUnits !== raw.units.length) return fail("totalUnits no coincide con la cantidad de unidades.");
  if (typeof raw.sha256 !== "string" || !SHA_RE.test(raw.sha256)) return fail("Huella SHA-256 de la orden ausente o inválida.");

  const unitCount = batch.unitCount as number, width = serialWidth(unitCount);
  const skus: OrderSku[] = [];
  const skuSeen = new Set<string>();
  for (const [i, s] of (raw.skus as unknown[]).entries()) {
    const at = `Modelo ${i + 1}`;
    if (!isObj(s) || typeof s.sku !== "string" || !SKU_RE.test(s.sku) || typeof s.name !== "string" || !s.name.trim() || s.name.length > 120
      || !nullableNum(s.widthMm) || !nullableNum(s.heightMm) || !nullableStr(s.material, 120) || !nullableStr(s.chipModel, 80)
      || (s.specStatus !== "REFERENCE" && s.specStatus !== "CONFIRMED") || typeof s.qrMm !== "number" || s.qrMm < LIMITS.minQrMm || s.qrMm > LIMITS.maxQrMm
      || !Number.isSafeInteger(s.quantity) || (s.quantity as number) < 1 || typeof s.serials !== "string") { errors.push({ message: `${at}: formato inválido.` }); continue; }
    if (skuSeen.has(s.sku)) errors.push({ message: `${at}: SKU ${s.sku} repetido.` });
    skuSeen.add(s.sku);
    skus.push({ sku: s.sku, name: s.name, widthMm: s.widthMm as number | null, heightMm: s.heightMm as number | null, material: s.material as string | null,
      chipModel: s.chipModel as string | null, specStatus: s.specStatus, qrMm: s.qrMm, quantity: s.quantity as number, serials: s.serials });
  }
  if (skus.some((s, i) => i && skus[i - 1].sku >= s.sku)) errors.push({ message: "Los modelos deben listarse ordenados por SKU." });
  const units: OrderUnit[] = [];
  const serials = new Set<number>(), codes = new Set<string>();
  for (const [i, u] of (raw.units as unknown[]).entries()) {
    const push = (m: string) => { if (errors.length < 200) errors.push({ message: `Unidad ${i + 1}: ${m}` }); };
    if (!isObj(u)) { push("formato inválido."); continue; }
    const { serial, label, publicCode, sku, qrUrl, nfcUrl } = u;
    if (!Number.isSafeInteger(serial) || (serial as number) < 1 || (serial as number) > unitCount) { push("número de fabricación fuera del lote."); continue; }
    if (serials.has(serial as number)) push(`número de fabricación ${serial} duplicado.`); serials.add(serial as number);
    if (typeof publicCode !== "string" || !isPetPublicCode(publicCode)) { push("código público inválido."); continue; }
    if (codes.has(publicCode)) push("código público duplicado."); codes.add(publicCode);
    if (label !== unitLabel(batch.ref, serial as number, width)) push("etiqueta inconsistente con el número de fabricación.");
    if (qrUrl !== petQrUrl(publicCode) || nfcUrl !== petNfcUrl(publicCode)) push("URL no corresponde al código público o usa un dominio no autorizado.");
    if (typeof sku !== "string" || !skuSeen.has(sku)) push("SKU no declarado en la orden.");
    units.push({ serial: serial as number, label: label as string, publicCode, sku: sku as string, qrUrl: qrUrl as string, nfcUrl: nfcUrl as string });
  }
  if (errors.length) return { ok: false, errors };
  // Agrupación, cantidades y números declarados por modelo.
  const order = new Map(skus.map((s, i) => [s.sku, i]));
  for (let i = 1; i < units.length; i++) {
    const a = units[i - 1], b = units[i], oa = order.get(a.sku)!, ob = order.get(b.sku)!;
    if (oa > ob || (oa === ob && a.serial >= b.serial)) { errors.push({ message: "Las unidades deben agruparse por SKU y ordenarse por número de fabricación." }); break; }
  }
  for (const s of skus) {
    const list = units.filter(u => u.sku === s.sku).map(u => u.serial);
    if (list.length !== s.quantity) errors.push({ message: `${s.sku}: declara ${s.quantity} unidades y contiene ${list.length}.` });
    if (compressSerials(list) !== s.serials) errors.push({ message: `${s.sku}: los números declarados no coinciden con las unidades.` });
  }
  // La configuración de impresión de cada modelo debe poder distribuirse (QR que caben en la página).
  for (const s of skus) {
    const res = computeUnitsLayout(units.filter(u => u.sku === s.sku).map(asManifestUnit), sheetOptionsFor(pc, s.qrMm));
    if (!res.ok) errors.push({ message: `${s.sku}: ${res.errors.join(" ")}` });
  }
  if (errors.length) return { ok: false, errors };
  const body: Omit<ManufacturingOrder, "sha256"> = {
    format: ORDER_FORMAT, version: ORDER_VERSION, orderId: raw.orderId, revision: raw.revision, issuedAt: raw.issuedAt as string, demo: raw.demo,
    manufacturer: raw.manufacturer as string | null, notes: raw.notes as string | null,
    batch: { ref: batch.ref, label: batch.label, line: batch.line as string, unitCount, manifestSha256: batch.manifestSha256, manifestVersion: MANIFEST_VERSION, origin: PET_COMMERCIAL_ORIGIN },
    print: pc, skus, units, totalUnits: units.length,
  };
  const sha = await sha256Hex(canonicalOrderText(body));
  if (sha !== raw.sha256) return fail("La huella SHA-256 no coincide: la orden fue alterada.");
  const approved = opts.approvedSha256?.trim().toLowerCase();
  if (approved && approved !== sha) return fail("La huella no coincide con la huella aprobada de la orden.");
  return { ok: true, order: { ...body, sha256: sha } };
}

/**
 * Contrasta una orden congelada con el estado actual del lote. No modifica la orden: si algo cambió (SKU reasignado,
 * unidad retirada o activada, identidad distinta, especificación editada), lo informa para emitir una orden nueva.
 */
export type OrderComparison = {
  /** Impiden reutilizar la orden: debe emitirse una nueva. */
  errors: Issue[];
  /** Cambios en dimensiones, material o chip de un SKU: afectan la fabricación; exigen revisión explícita antes de reutilizar. */
  physical: Issue[];
  /** Cambios descriptivos (nombre o estado de la especificación): se informan. */
  warnings: Issue[];
};

export function compareOrderWithSnapshot(o: ManufacturingOrder, snap: OrderSnapshot): OrderComparison {
  const errors: Issue[] = [], warnings: Issue[] = [], physical: Issue[] = [];
  if (o.batch.ref !== snap.batch.ref) return { errors: [{ message: `La orden es del lote ${o.batch.ref} y este lote es ${snap.batch.ref}.` }], physical, warnings };
  if (o.batch.manifestSha256 !== snap.batch.manifestSha256) errors.push({ message: "La huella del manifiesto de la orden no es la aprobada para este lote." });
  if (!snap.batch.manifestMatches) errors.push({ message: "La regeneración del manifiesto desde la base no coincide con la huella aprobada." });
  if (o.batch.label !== snap.batch.label || o.batch.unitCount !== snap.batch.unitCount) errors.push({ message: "Los datos congelados del lote difieren." });
  if (o.demo !== snap.demo) errors.push({ message: o.demo ? "La orden es una DEMO y no puede usarse en este entorno." : "La orden se emitió en otro entorno." });
  const skuById = new Map(snap.skus.map(s => [s.id, s]));
  const bySerial = new Map(snap.units.map(u => [u.serial, u]));
  const push = (m: string) => { if (errors.length < 200) errors.push({ message: m }); };
  for (const u of o.units) {
    const cur = bySerial.get(u.serial);
    if (!cur) { push(`Unidad ${u.serial}: ya no existe en el lote.`); continue; }
    if (cur.publicCode !== u.publicCode) { push(`Unidad ${u.serial}: el código público difiere.`); continue; }
    const curSku = cur.skuId ? skuById.get(cur.skuId)?.sku ?? "?" : null;
    if (curSku !== u.sku) push(`Unidad ${u.serial}: SKU en la orden ${u.sku}, actualmente ${curSku ?? "sin SKU"}.`);
    const reason = exclusionReason(cur, skuById, snap.batch.line);
    if (reason && reason !== "NO_SKU") push(`Unidad ${u.serial}: ya no es elegible (${EXCLUSION[reason]}).`);
  }
  const byCode = new Map(snap.skus.map(s => [s.sku, s]));
  for (const s of o.skus) {
    const cur = byCode.get(s.sku);
    if (!cur) { push(`${s.sku}: el SKU ya no existe.`); continue; }
    const diff = (fields: [string, unknown, unknown][]) => fields.filter(([, a, b]) => a !== b).map(([k, a, b]) => `${k}: ${a ?? "pendiente"} → ${b ?? "pendiente"}`);
    const phys = diff([["ancho (mm)", s.widthMm, num(cur.widthMm)], ["alto (mm)", s.heightMm, num(cur.heightMm)], ["material", s.material, cur.material], ["chip", s.chipModel, cur.chipModel]]);
    if (phys.length) physical.push({ message: `${s.sku}: cambio FÍSICO desde la emisión (${phys.join("; ")}). La orden conserva los datos de su emisión; revisa con el fabricante antes de reutilizarla.` });
    const desc = diff([["nombre", s.name, cur.name], ["especificación", s.specStatus, cur.specStatus]]);
    if (desc.length) warnings.push({ message: `${s.sku}: cambio descriptivo desde la emisión (${desc.join("; ")}). La orden conserva los datos de su emisión.` });
  }
  return { errors, physical, warnings };
}

// ─── CSV público de producción ─────────────────────────────────────────────────────────────────────────────

export const PRODUCTION_CSV_HEADER = ["orden", "lote", "numero_fabricacion", "etiqueta", "sku", "modelo", "codigo_publico", "url_qr", "url_nfc"] as const;
/** Celda CSV: comillas cuando hacen falta (RFC 4180). Los identificadores y URL validados se escriben tal cual. */
const csvCell = (v: string | number) => { const s = String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/**
 * Texto EDITABLE (nombre del modelo, fabricante…): neutraliza la interpretación como fórmula en Excel, LibreOffice o
 * Google Sheets. Comillas solas no bastan: si el texto empieza (tras espacios o caracteres de control) por = + - @ o
 * tabulación/retorno, se antepone un apóstrofo; además se eliminan los caracteres de control y los saltos de línea.
 */
export function safeSheetText(v: string) {
  const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, " ");
  return /^[\s\u00a0\u3000]*[=+\-@\uff1d\uff0b\uff0d\uff20]/.test(s) || /^[\t\r]/.test(String(v)) ? `'${s}` : s;
}

/** CSV público (UTF-8 con BOM, CRLF), en el mismo orden que las planchas: por SKU y luego por número. */
export function buildProductionCsv(o: ManufacturingOrder) {
  const name = new Map(o.skus.map(s => [s.sku, s.name]));
  const lines = [
    `# SmartNFC · Orden de fabricación ${o.orderId}${o.demo ? ` · ${DEMO_MARK}` : ""}`,
    `# Lote ${o.batch.ref} · ${o.totalUnits} unidades · Orden SHA-256 ${o.sha256} · Manifiesto SHA-256 ${o.batch.manifestSha256}`,
    "# Solo datos públicos: sin códigos privados de activación ni datos personales.",
    PRODUCTION_CSV_HEADER.join(","),
    ...o.units.map(u => [o.orderId, o.batch.ref, u.serial, u.label, u.sku, safeSheetText(name.get(u.sku) ?? ""), u.publicCode, u.qrUrl, u.nfcUrl].map(csvCell).join(",")),
  ];
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export const orderFilenames = (o: ManufacturingOrder) => ({
  json: `${o.orderId}.json`, csv: `${o.orderId}-produccion.csv`, pdf: (sku?: string) => `${o.orderId}-${sku ?? "completa"}.pdf`,
  /** E1.8: solo la portada-resumen, sin planchas de QR. */
  summary: `${o.orderId}-resumen.pdf`,
});
