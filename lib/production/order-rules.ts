// SmartNFC Core · E1.7 — reglas de emisión y archivos de una orden persistente.
// Módulo puro (navegador y servidor): la pantalla muestra los mismos bloqueos que el servidor aplica al emitir. El servidor
// SIEMPRE los vuelve a evaluar dentro de la transacción; lo que calcule el navegador nunca autoriza nada.
import {
  buildProductionCsv, compressSerials, orderFilenames, pieceFitWarning, planSections, serializeOrder,
  type Evaluation, type ManufacturingOrder, type OrderSnapshot, type PrintConfig,
} from "./manufacturing-order";
import { sha256Hex, type Issue } from "./pet-manifest";

export const CANCELLED_MARK = "ORDEN CANCELADA — NO FABRICAR";
export const CANCELLED_FILE_PREFIX = "CANCELADA-";
export const CANCEL_REASON_MIN = 10;
export const CANCEL_REASON_MAX = 500;

/** Estado que no forma parte de la instantánea P2b pero condiciona la emisión. */
export type OrderGate = {
  /** UNVERIFIABLE: lote importado, sin huella registrada de su archivo privado. */
  privateFile: "VERIFIED" | "PENDING" | "UNVERIFIABLE";
  batchStatus: string;
  /** Unidades comprometidas en órdenes vigentes, o retenidas (`held`) por una orden cancelada después de entregarse. */
  commitments: { serial: number; orderRef: string; held: boolean }[];
};

/** Motivos que impiden la emisión comercial. Vacío = puede emitirse (además de las validaciones de buildOrder). */
export function commercialBlockers(snap: OrderSnapshot, gate: OrderGate, evaluation: Evaluation, print: PrintConfig, qrMmBySku: Record<string, number>): Issue[] {
  const out: Issue[] = [];
  if (gate.privateFile === "PENDING") out.push({ message: "El archivo privado del lote todavía no se verifica (Producción → Nuevo lote → Lotes creados recientemente)." });
  if (gate.privateFile === "UNVERIFIABLE") out.push({ message: "El lote se importó y no tiene registrada la huella de su archivo privado: no puede verificarse y no admite órdenes comerciales." });
  if (gate.batchStatus === "RECEIVED" || gate.batchStatus === "CLOSED") out.push({ message: "El lote ya se recibió completo: sus piezas existen y no pueden volver a ordenarse." });
  const specs = new Map(snap.skus.map(s => [s.sku, s]));
  for (const s of planSections(evaluation.eligible, print, qrMmBySku, specs)) {
    const spec = specs.get(s.sku);
    if (spec?.specStatus !== "CONFIRMED") { out.push({ message: `${s.sku}: la ficha del SKU no está confirmada.` }); continue; }
    if (!spec.widthMm || !spec.heightMm || !spec.material || !spec.chipModel) { out.push({ message: `${s.sku}: la ficha confirmada está incompleta (medidas, material o chip).` }); continue; }
    const fit = s.layout && pieceFitWarning(s.qrMm, s.layout.cellWidthMm, spec);
    if (fit) out.push({ message: `${s.sku}: ${fit}` });
  }
  const bySerial = new Map(gate.commitments.map(c => [c.serial, c]));
  const taken = new Map<string, { held: boolean; serials: number[] }>();
  for (const u of evaluation.eligible) {
    const c = bySerial.get(u.serial);
    if (c) taken.set(c.orderRef, { held: c.held, serials: [...(taken.get(c.orderRef)?.serials ?? []), u.serial] });
  }
  for (const [ref, t] of taken) out.push({ message: t.held
    ? `Unidades retenidas por la orden cancelada ${ref} hasta verificar su situación física: ${compressSerials(t.serials)}.`
    : `Unidades ya comprometidas en la orden vigente ${ref}: ${compressSerials(t.serials)}.` });
  return out;
}

/**
 * Huella de lo que el operador revisó en pantalla: unidades, SKU, fichas y tamaños de QR. Si al emitir el estado real ya no
 * coincide, el servidor no emite nada y pide revisar de nuevo.
 */
export async function reviewToken(snap: OrderSnapshot, evaluation: Evaluation, qrMmBySku: Record<string, number>) {
  const used = new Set(evaluation.bySku.map(s => s.sku));
  return sha256Hex(JSON.stringify([snap.batch.manifestSha256, evaluation.eligible.map(u => [u.serial, u.publicCode, u.sku]),
    snap.skus.filter(s => used.has(s.sku)).map(s => [s.sku, s.name, s.widthMm, s.heightMm, s.material, s.chipModel, s.specStatus, qrMmBySku[s.sku] ?? null])]));
}

/**
 * ¿El texto parece contener un código privado de activación? (16 símbolos del alfabeto de SmartNFC Pet, seguidos o
 * agrupados de a 4. Puede no llevar ningún número: ocurre en ~0,6 % de los códigos.) Se usa en los campos libres de la orden y en el motivo de cancelación.
 */
export function mentionsPrivateCode(text: string) {
  for (const m of text.toUpperCase().matchAll(/(?<![A-Z0-9])(?=([A-Z0-9]{4}(?:[\s\-–—_.·]*[A-Z0-9]{4}){3})(?![A-Z0-9]))/g)) {
    const code = m[1].replace(/[^A-Z0-9]/g, "");
    if (/^[ABCDEFGHJKMNPQRSTWXYZ2-9]{16}$/.test(code) && /[A-Z]/.test(code)) return true;
  }
  return false;
}

/**
 * Archivos públicos de una orden guardada. El JSON son siempre los bytes originales. Una orden cancelada no entrega el CSV de
 * producción (E1.8): conserva como registro el JSON y el PDF-resumen marcado, sin planchas (ver renderOrderPdf).
 */
export function orderPublicFiles(order: ManufacturingOrder, cancelled: boolean) {
  const names = orderFilenames(order), tag = cancelled ? CANCELLED_FILE_PREFIX : "";
  return {
    json: { name: tag + names.json, text: serializeOrder(order) },
    csv: cancelled ? null : { name: names.csv, text: buildProductionCsv(order) },
  };
}
