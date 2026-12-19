// SmartNFC Core · E1.8 — paquete estándar de fabricación para el proveedor: un ZIP autocontenido y verificable.
// Se arma SOLO con la instantánea histórica de la orden (ya verificada por parseOrder): nunca lee el catálogo ni el lote actual y
// contiene únicamente las unidades de la orden. Módulo puro y determinista: la misma orden produce los mismos bytes.
// Solo datos públicos. Quien lo entrega es orders.ts (releaseOrderPackage), que exige una orden vigente y registra la entrega.
import { zipSync, type Zippable } from "fflate";
import { DEMO_MARK, SPEC_STATUS_TEXT, buildProductionCsv, planSections, safeSheetText, type ManufacturingOrder } from "./manufacturing-order";
import { renderOrderPdf } from "./order-pdf";

export const PACKAGE_FORMAT = "smartnfc.supplier-package";
export const PACKAGE_VERSION = 1;
export const PACKAGE_MANIFEST = "MANIFIESTO.json";

export type PackageFile = { path: string; description: string; bytes: number; sha256: string; sku?: string; units?: number; pages?: number };
export type PackageManifest = {
  format: typeof PACKAGE_FORMAT; version: number; demo: boolean;
  order: { ref: string; revision: number; issuedAt: string; supplier: string | null; sha256: string };
  batch: { ref: string; manifestSha256: string };
  totalUnits: number;
  skus: { sku: string; quantity: number; serials: string; qrMm: number }[];
  files: PackageFile[];
};
export type OrderPackage = { filename: string; bytes: Uint8Array; sha256: string; manifest: PackageManifest };

async function sha256(bytes: Uint8Array) {
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))].map(b => b.toString(16).padStart(2, "0")).join("");
}
const utf8 = (s: string) => new TextEncoder().encode(s);
const cell = (v: string | number) => { const s = String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export const SPEC_CSV_HEADER = ["sku", "modelo", "ancho_mm", "alto_mm", "material", "chip", "especificacion", "cantidad", "numeros_fabricacion", "qr_mm", "zona_silencio_mm", "qr_con_zona_mm", "modulo_mm", "paginas_plancha"];
function specsCsv(o: ManufacturingOrder) {
  const layouts = new Map(planSections(o.units, o.print, Object.fromEntries(o.skus.map(s => [s.sku, s.qrMm])), new Map()).map(s => [s.sku, s.layout!]));
  const rows = o.skus.map(s => {
    const L = layouts.get(s.sku)!;
    return [s.sku, safeSheetText(s.name), s.widthMm ?? "pendiente", s.heightMm ?? "pendiente", safeSheetText(s.material ?? "pendiente"), safeSheetText(s.chipModel ?? "pendiente"),
      SPEC_STATUS_TEXT[s.specStatus], s.quantity, s.serials, s.qrMm, L.quietMm.toFixed(2), L.cellWidthMm.toFixed(2), L.moduleMm.toFixed(3), L.pages];
  });
  return "\uFEFF" + [`# SmartNFC · Especificaciones de la orden ${o.orderId}${o.demo ? ` · ${DEMO_MARK}` : ""}`, SPEC_CSV_HEADER.join(","), ...rows.map(r => r.map(cell).join(","))].join("\r\n") + "\r\n";
}

function instructions(o: ManufacturingOrder, files: PackageFile[]) {
  return "\uFEFF" + [
    ...(o.demo ? [DEMO_MARK, "Orden ficticia generada fuera de producción. No fabricar.", ""] : []),
    "SmartNFC · PAQUETE DE FABRICACIÓN",
    `Orden: ${o.orderId} (revisión ${o.revision})`,
    `Emitida: ${o.issuedAt}`,
    `Proveedor: ${o.manufacturer ?? "no indicado"}`,
    `Total: ${o.totalUnits} unidades · ${o.skus.length} modelo(s)`,
    ...(o.notes ? [`Observaciones: ${o.notes}`] : []),
    "",
    "CONTENIDO",
    ...files.map(f => `- ${f.path}: ${f.description}`),
    `- ${PACKAGE_MANIFEST}: identificación de la orden, cantidades y huella SHA-256 de cada archivo`,
    "",
    "ANTES DE FABRICAR",
    "1. Compare la huella SHA-256 del archivo ZIP con la que le informe SmartNFC por otro medio.",
    `   En Windows (PowerShell): Get-FileHash archivo.zip   ·   En Mac o Linux: shasum -a 256 archivo.zip`,
    "2. Confirme que la orden, la revisión y las cantidades son las acordadas.",
    "3. Si algo no coincide, no fabrique y avise a SmartNFC.",
    "",
    "IMPRESIÓN DE LOS QR",
    "- Imprima las planchas al 100 %, sin «ajustar a la página». La barra de control debe medir 50 mm.",
    "- Los QR son vectoriales, en negro 100 %. No los redibuje, deforme ni convierta en imagen.",
    "- El tamaño de QR indicado NO incluye la zona de silencio. Esa franja blanca no debe recortarse ni cubrirse.",
    "- El tamaño se comprobó solo por geometría: no considera perforaciones, bordes, textos ni tolerancias. Ante una duda, consulte antes de producir.",
    "",
    "UNIDADES",
    "- Fabrique exactamente una pieza por cada fila de unidades.csv, en el modelo indicado.",
    "- Cada QR corresponde a un único número de fabricación. No repita, omita, sustituya ni agregue unidades.",
    "- Informe las mermas por número de fabricación. No reutilice ese QR en otra pieza sin autorización.",
    "- url_nfc es la dirección asociada al chip. No grabe ni bloquee chips salvo indicación escrita de SmartNFC.",
    "",
    "Este paquete contiene solo datos públicos. Si SmartNFC informa que la orden fue cancelada, deje de fabricar y no use estos archivos.",
    "",
  ].join("\r\n");
}

/** La orden debe haber pasado por parseOrder o buildOrder. No decide si puede entregarse: eso lo hace releaseOrderPackage. */
export async function buildOrderPackage(order: ManufacturingOrder): Promise<OrderPackage> {
  const entries: { path: string; data: Uint8Array; meta: Omit<PackageFile, "path" | "bytes" | "sha256"> }[] = [];
  const cover = await renderOrderPdf(order, { coverOnly: true });
  entries.push({ path: "orden.pdf", data: cover.bytes, meta: { description: "orden de fabricación: modelos, cantidades y especificaciones", pages: cover.pages } });
  for (const s of order.skus) {
    const r = await renderOrderPdf(order, { onlySku: s.sku });
    entries.push({ path: `planchas/${s.sku}.pdf`, data: r.bytes, meta: { description: `planchas de QR vectoriales de ${s.sku}`, sku: s.sku, units: r.units, pages: r.pages } });
  }
  entries.push({ path: "unidades.csv", data: utf8(buildProductionCsv(order)), meta: { description: "una fila por pieza: número, modelo, código público y direcciones", units: order.totalUnits } });
  entries.push({ path: "especificaciones.csv", data: utf8(specsCsv(order)), meta: { description: "medidas, material, chip y tamaño de QR por modelo" } });
  const describe = async (e: (typeof entries)[number]): Promise<PackageFile> => ({ path: e.path, ...e.meta, bytes: e.data.length, sha256: await sha256(e.data) });
  const files = await Promise.all(entries.map(describe));
  const readme = { path: "INSTRUCCIONES.txt", data: utf8(instructions(order, files)), meta: { description: "instrucciones para el proveedor" } };
  entries.unshift(readme); files.unshift(await describe(readme));

  const manifest: PackageManifest = {
    format: PACKAGE_FORMAT, version: PACKAGE_VERSION, demo: order.demo,
    order: { ref: order.orderId, revision: order.revision, issuedAt: order.issuedAt, supplier: order.manufacturer, sha256: order.sha256 },
    batch: { ref: order.batch.ref, manifestSha256: order.batch.manifestSha256 },
    totalUnits: order.totalUnits,
    skus: order.skus.map(s => ({ sku: s.sku, quantity: s.quantity, serials: s.serials, qrMm: s.qrMm })),
    files,
  };
  // Fecha fija de las entradas: la de emisión. Se arma con componentes LOCALES porque el formato ZIP guarda hora local; a mediodía
  // no hay cambios de horario, así que el resultado no depende de la zona horaria del servidor.
  const [y, m, d] = order.issuedAt.slice(0, 10).split("-").map(Number), mtime = new Date(y, m - 1, d, 12);
  const tree: Zippable = {};
  for (const e of [{ path: PACKAGE_MANIFEST, data: utf8(JSON.stringify(manifest, null, 2) + "\n") }, ...entries]) tree[`${order.orderId}/${e.path}`] = [e.data, { mtime }];
  const bytes = zipSync(tree, { level: 6 });
  return { filename: `${order.demo ? "DEMO-" : ""}${order.orderId}-paquete.zip`, bytes, sha256: await sha256(bytes), manifest };
}
