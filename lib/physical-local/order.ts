// L3 · Líneas de soportes de acrílico (Studio Local) en carrito y pedidos. Módulo puro (navegador y servidor).
// La línea guarda: producto (formato), opciones { plantilla, orientacion } y el diseño (LocalDesign). Con eso se
// reconstruye el MISMO borrador que dibuja Studio Local, la vista previa de Superadmin y los archivos bajo demanda.
import { isLocalSupportId, layoutLocal, localImageDpi, sanitizeLocalDraft, LOCAL_IMAGE_LABELS, type LocalDesign, type LocalDraft, type LocalImageSlot, type LocalSupportId } from "./design";

export const isLocalProduct = (id: unknown): id is LocalSupportId => isLocalSupportId(id);
/** Especificaciones industriales del acrílico: NO confirmadas por el fabricante. Mientras sea false, no se fabrica. */
export const LOCAL_SPECS_CONFIRMED = false as boolean;

/** Diseño saneado (nunca confía en lo recibido). null si no hay diseño. */
export function sanitizeLocalLineDesign(raw: unknown): LocalDesign | null {
  if (!raw || typeof raw !== "object") return null;
  return sanitizeLocalDraft({ design: raw }).design;
}
/** Borrador completo de una línea: el formato sale del producto, no del navegador. */
export function localDraftOf(productId: LocalSupportId, options: Record<string, string> | undefined, design: LocalDesign | null): LocalDraft {
  return sanitizeLocalDraft({ support: productId, plantilla: options?.plantilla, orientation: options?.orientacion === "horizontal" ? "horizontal" : "vertical", design: design ?? {} });
}
/** Opciones de carrito de un borrador (plantilla y orientación). */
export const localOptionsOf = (d: LocalDraft): Record<string, string> => ({ plantilla: d.plantilla, orientacion: d.orientation === "horizontal" ? "horizontal" : "vertical" });

const KIND: Record<LocalImageSlot, "logo" | "photo" | "art"> = { logo: "logo", photo: "photo", art: "art" };
/** Diagnóstico con el mismo dibujador: textos recortados, imágenes impresas y resolución efectiva (tamaño físico real). */
export function diagnoseLocalLine(productId: LocalSupportId, options: Record<string, string> | undefined, design: LocalDesign | null) {
  if (!design) return { overflow: [] as string[], findings: [] as string[], requiredRefs: [] as string[], hasDesign: false };
  const draft = localDraftOf(productId, options, design);
  const l = layoutLocal(draft, { qrValue: "https://smartnfc.cl", sample: true });
  const overflow = [...new Set(l.issues.filter(i => i.field !== "nfc").map(i => i.field))];
  const requiredRefs = [...new Set(l.shapes.flatMap(s => (s.t === "image" && s.ref ? [s.ref] : [])))];
  const findings = localImageDpi(draft).filter(d => d.dpi < 300).map(d => `${LOCAL_IMAGE_LABELS[d.slot]}: ${d.dpi} ppp efectivos (bajo 300) en el soporte.`);
  return { overflow, findings, requiredRefs, hasDesign: true };
}
/** Imágenes de la línea por zona (para el plan de resolución y los archivos). */
export const localImageSlots = (design: LocalDesign | null) =>
  (Object.entries(design?.images ?? {}) as [LocalImageSlot, NonNullable<LocalDesign["images"]>[LocalImageSlot]][]).filter(([, i]) => !!i).map(([slot, i]) => ({ slot, kind: KIND[slot], img: i! }));
