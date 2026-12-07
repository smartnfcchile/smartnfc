// C3a · Reglas puras de los pedidos públicos (compra como invitado, SIN PAGO, confirmación manual de SmartNFC).
// Reutiliza el carrito (validación y precios del servidor), el comprador de B3.2 y el dibujador común de Studio.
// Tres estados independientes: comercial (status), pago (paymentStatus) y producción (productionStatus).
// Confirmar un pedido NO lo marca como pagado. Fabricar exige, además, pago, archivos, QR definitivo y revisión humana.
import { createHash } from "node:crypto";
import { isDeliveryMode, type DeliveryMode, type DeliveryOption } from "../../content/commerce/delivery";
import { purchasability, priceCart, validateCartInput, type CartItemInput, type PricedCart } from "../cart/rules";
import { REPLACEMENT_KIND, type CartProductId } from "../cart/products";
import { validateBuyer, type BuyerDraft } from "../checkout/buyer";
import { choiceFromOptions, isStudioProduct, sanitizeStudioDesign, studioImageFindings, studioSides, type StudioDesign, type StudioImageSlot } from "../physical-card/public-design";
import { layoutCard } from "../physical-card/render";
import { IMAGE_LIMITS } from "../images/image-header";
import type { LocalDesign } from "../physical-local/design";
import { LOCAL_SPECS_CONFIRMED, diagnoseLocalLine, isLocalProduct, localImageSlots, sanitizeLocalLineDesign } from "../physical-local/order";
import { effectivePrintDpi, planImages, sameAspect, type ImagePlan } from "./image-plan";

// ---------- Configuración ----------
/** Servidor: única autorización para RECIBIR pedidos. Apagado por defecto. */
export const ordersEnabled = () => process.env.ORDERS_ENABLED === "1";
/**
 * Datos reales de compradores: DESHABILITADO en C3a (falta aviso de privacidad aprobado y almacenamiento productivo).
 * Mientras sea false, el servidor solo acepta datos ficticios (correos de dominios reservados) y marca el pedido ficticio.
 */
export const ORDERS_ACCEPT_REAL_DATA = false as boolean;
import { ORDER_CONSENT_VERSION } from "./public";
export { ORDER_CONSENT_VERSION, ORDER_CONSENT_LABEL } from "./public";
/** Plazo de conservación (días), configurable con ORDER_RETENTION_DAYS (30–3650). Pedidos ficticios: 30 días. */
export function orderRetentionDays(fictitious: boolean): number {
  if (fictitious) return 30;
  const n = Number(process.env.ORDER_RETENTION_DAYS);
  return Number.isInteger(n) && n >= 30 && n <= 3650 ? n : 365;
}
export const UPLOAD_TOKEN_TTL_MS = 24 * 3600_000;
export const ORDER_MAX_BODY = 64_000;
/**
 * C3b.2 · Límites de archivos por pedido. Holgados para pedidos corporativos (20 líneas con foto propia más logo y
 * gráficas compartidas, deduplicados por huella) y acotados para el consumo de almacenamiento: 40 archivos distintos y
 * 300 MB declarados en total (las subidas no pueden superar el peso declarado: se verifican por huella y peso máximo).
 */
export const ORDER_ASSET_LIMITS = { files: 40, totalBytes: 300 * 1024 * 1024 } as const;

// ---------- Numeración ----------
/** SNFC-AÑO-CORRELATIVO (6 dígitos, crece si hiciera falta). El correlativo lo asigna la base de forma atómica. */
export const formatOrderNumber = (year: number, seq: number) => `SNFC-${year}-${String(seq).padStart(6, "0")}`;
export const ORDER_NUMBER = /^SNFC-\d{4}-\d{6,}$/;
/** Año del pedido en la zona horaria de Chile. */
export const orderYear = (now: Date) => Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric" }).format(now));
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// ---------- Estados ----------
export const ORDER_STATUSES = ["RECEIVED", "CONFIRMED", "COMPLETED", "CANCELLED"] as const;
export const PAYMENT_STATUSES = ["PENDING", "PAID", "REFUNDED"] as const;
export const PRODUCTION_STATUSES = ["NOT_STARTED", "IN_PRODUCTION", "READY", "SHIPPED", "DELIVERED"] as const;
export const DESIGN_REVIEWS = ["NOT_REQUIRED", "PENDING", "APPROVED", "CHANGES_REQUESTED"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
export type ProductionStatus = (typeof PRODUCTION_STATUSES)[number];
export type DesignReview = (typeof DESIGN_REVIEWS)[number];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = { RECEIVED: "Recibido · por confirmar", CONFIRMED: "Confirmado", COMPLETED: "Completado", CANCELLED: "Cancelado" };
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = { PENDING: "Pago pendiente", PAID: "Pagado", REFUNDED: "Reembolsado" };
export const PRODUCTION_STATUS_LABELS: Record<ProductionStatus, string> = { NOT_STARTED: "Sin iniciar", IN_PRODUCTION: "En fabricación", READY: "Listo", SHIPPED: "Despachado", DELIVERED: "Entregado" };
export const DESIGN_REVIEW_LABELS: Record<DesignReview, string> = { NOT_REQUIRED: "No requiere diseño", PENDING: "Revisión pendiente", APPROVED: "Diseño aprobado", CHANGES_REQUESTED: "Cambios solicitados" };

const ORDER_FLOW: Record<OrderStatus, readonly OrderStatus[]> = { RECEIVED: ["CONFIRMED", "CANCELLED"], CONFIRMED: ["COMPLETED", "CANCELLED"], COMPLETED: [], CANCELLED: [] };
const PRODUCTION_FLOW: Record<ProductionStatus, readonly ProductionStatus[]> = { NOT_STARTED: ["IN_PRODUCTION"], IN_PRODUCTION: ["READY"], READY: ["SHIPPED", "DELIVERED"], SHIPPED: ["DELIVERED"], DELIVERED: [] };
export const canChangeOrderStatus = (from: OrderStatus, to: OrderStatus) => ORDER_FLOW[from].includes(to);
export const canChangeProduction = (from: ProductionStatus, to: ProductionStatus) => PRODUCTION_FLOW[from].includes(to);

// ---------- Bloqueos de fabricación ----------
export type LineDiagnostics = { overflow: string[]; findings: string[]; requiredRefs: string[]; hasDesign: boolean };
export type ProductionCheck = {
  status: OrderStatus; paymentStatus: PaymentStatus;
  lines: { lineKey: string; productId: string; designReview: DesignReview; profileCardId: string | null; diagnostics: LineDiagnostics }[];
  assets: { ref: string; status: "PENDING" | "RECEIVED"; lowResolution?: boolean; resolutionAccepted?: boolean }[];
};
/** Motivos que impiden iniciar la fabricación. Vacío = se puede fabricar. */
export function productionBlockers(o: ProductionCheck): string[] {
  const out: string[] = [];
  if (o.status !== "CONFIRMED") out.push("El pedido no está confirmado.");
  if (o.paymentStatus !== "PAID") out.push("El pago no está confirmado.");
  const missing = o.assets.filter(a => a.status !== "RECEIVED").length;
  if (missing) out.push(`Faltan ${missing} archivo${missing === 1 ? "" : "s"} de imagen.`);
  const low = o.assets.filter(a => a.status === "RECEIVED" && a.lowResolution && !a.resolutionAccepted).length;
  if (low) out.push(`${low} imagen${low === 1 ? "" : "es"} con resolución bajo 300 ppp: requiere${low === 1 ? "" : "n"} revisión humana.`);
  if (o.lines.some(l => isLocalProduct(l.productId)) && !LOCAL_SPECS_CONFIRMED) out.push("Soportes de acrílico: especificaciones industriales sin confirmar con el fabricante.");
  o.lines.forEach((l, i) => {
    // L3 · Soporte de acrílico: el punto NFC/QR definitivo se crea o vincula después del pago confirmado (L4), inactivo
    // mientras no exista Local Pro vigente. Hasta entonces solo existe el QR de muestra.
    if (isLocalProduct(l.productId)) {
      const n = `Soporte ${i + 1}`;
      if (!l.diagnostics.hasDesign) out.push(`${n}: sin diseño de Studio Local (coordinar con el cliente).`);
      if (l.diagnostics.overflow.length) out.push(`${n}: textos recortados (${l.diagnostics.overflow.join(", ")}).`);
      out.push(`${n}: QR de muestra; falta crear o vincular el Punto Inteligente NFC/QR definitivo (después del pago).`);
      if (l.designReview !== "APPROVED") out.push(`${n}: falta la aprobación humana del diseño.`);
      return;
    }
    if (!isStudioProduct(l.productId)) return;
    const n = `Tarjeta ${i + 1}`;
    if (!l.diagnostics.hasDesign) out.push(`${n}: sin diseño de Studio (coordinar con el cliente).`);
    if (l.diagnostics.overflow.length) out.push(`${n}: textos recortados (${l.diagnostics.overflow.join(", ")}).`);
    if (!l.profileCardId) out.push(`${n}: QR de muestra; falta vincular el perfil y su QR definitivo.`);
    if (l.designReview !== "APPROVED") out.push(`${n}: falta la aprobación humana del diseño.`);
  });
  return out;
}

// ---------- Validación del pedido ----------
/** `design`: StudioDesign (tarjeta) o LocalDesign (soporte de acrílico, L3). */
export type OrderLineInput = CartItemInput & { design: StudioDesign | LocalDesign | null };
export type OrderInput = { idempotencyKey: string; items: OrderLineInput[]; buyer: BuyerDraft; consentVersion: string; fictitious: boolean };
export type PreparedLine = OrderLineInput & { key: string; position: number; diagnostics: LineDiagnostics; designReview: DesignReview };
/** Archivo de producción declarado por el navegador (se verifica al recibirlo). */
export type DeclaredImage = { sha256: string; type: "image/png" | "image/jpeg"; bytes: number; width: number; height: number; variant: "optimized" | "original"; originalBytes: number };
export type PreparedAsset = { ref: string; kind: "logo" | "photo" | "art"; width: number; height: number; plan: ImagePlan; declared: DeclaredImage | null; lowResolution: boolean };
export type PreparedOrder = { input: OrderInput; priced: PricedCart; lines: PreparedLine[]; assets: PreparedAsset[] };

const int = (v: unknown, min: number, max: number) => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= max ? v : null);
/** Valida los metadatos que el navegador declara para la versión de producción de una imagen. */
export function cleanDeclaredImage(raw: unknown, plan: ImagePlan): DeclaredImage | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const sha256 = typeof r.sha256 === "string" && /^[a-f0-9]{64}$/.test(r.sha256) ? r.sha256 : null;
  const type = r.type === "image/png" || r.type === "image/jpeg" ? r.type : null;
  const bytes = int(r.bytes, 1, IMAGE_LIMITS.maxBytes), originalBytes = int(r.originalBytes, 1, IMAGE_LIMITS.maxBytes);
  const width = int(r.width, IMAGE_LIMITS.minSide, plan.originalWidth), height = int(r.height, IMAGE_LIMITS.minSide, IMAGE_LIMITS.maxSide);
  const variant = r.variant === "optimized" || r.variant === "original" ? r.variant : null;
  if (!sha256 || !type || !bytes || !originalBytes || !width || !height || !variant) return null;
  if (!sameAspect(width, height, plan.originalWidth, plan.originalHeight)) return null; // nunca deformar
  return { sha256, type, bytes, width, height, variant, originalBytes };
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
function cleanBuyer(raw: unknown): BuyerDraft {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const a = (r.address && typeof r.address === "object" ? r.address : {}) as Record<string, unknown>;
  const inv = (r.invoice && typeof r.invoice === "object" ? r.invoice : {}) as Record<string, unknown>;
  return {
    name: str(r.name, 80), email: str(r.email, 254).toLowerCase(), phone: str(r.phone, 24),
    delivery: isDeliveryMode(r.delivery) ? r.delivery : ("" as never),
    address: { street: str(a.street, 120), number: str(a.number, 20), unit: str(a.unit, 40), commune: str(a.commune, 80), region: str(a.region, 80) },
    document: r.document === "factura" ? "factura" : r.document === "boleta" ? "boleta" : ("" as never),
    invoice: { rut: str(inv.rut, 14), businessName: str(inv.businessName, 120), activity: str(inv.activity, 120), address: str(inv.address, 160) },
  };
}

const SLOT_KIND: Record<StudioImageSlot, "logo" | "photo" | "art"> = { logo: "logo", photo: "photo", front: "art", back: "art" };
const IMAGE_SLOT_KIND_LABEL = { logo: "Logo", photo: "Foto", art: "Gráfica" } as const;
export { effectivePrintDpi };
/** Diagnóstico del diseño con el MISMO dibujador de la vista previa y el PDF: textos recortados, resolución e imágenes impresas. */
export function diagnoseLine(productId: string, options: Record<string, string> | undefined, design: StudioDesign | LocalDesign | null): LineDiagnostics {
  if (isLocalProduct(productId)) return diagnoseLocalLine(productId, options, design as LocalDesign | null);
  if (!isStudioProduct(productId) || !design) return { overflow: [], findings: [], requiredRefs: [], hasDesign: false };
  const { plantilla } = choiceFromOptions(options);
  const sides = studioSides(plantilla, design as StudioDesign);
  const overflow = new Set<string>();
  for (const s of [sides.front, sides.back]) for (const i of layoutCard(s, { qrValue: "https://smartnfc.cl", sample: true }).issues) overflow.add(i.field);
  const requiredRefs = new Set<string>();
  for (const s of [sides.front, sides.back]) for (const f of [s.logoFit, s.photoFit, s.artFit]) if (f?.ref) requiredRefs.add(f.ref);
  return { overflow: [...overflow], findings: studioImageFindings(sides.front, sides.back).map(f => f.message), requiredRefs: [...requiredRefs], hasDesign: true };
}

export type OrderValidation = { ok: true; order: PreparedOrder } | { ok: false; errors: string[]; fields?: Record<string, string> };

/** D1 · `deliveryOptions`: configuración vigente (Superadmin); por defecto, la del código. */
export function validateOrderInput(raw: unknown, deliveryOptions?: Readonly<Record<DeliveryMode, DeliveryOption>>): OrderValidation {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const idempotencyKey = typeof r.idempotencyKey === "string" && /^[A-Za-z0-9_-]{22,64}$/.test(r.idempotencyKey) ? r.idempotencyKey : "";
  if (!idempotencyKey) return { ok: false, errors: ["Solicitud no válida."] };
  if (r.consent !== true || r.consentVersion !== ORDER_CONSENT_VERSION) return { ok: false, errors: ["Debes aceptar el tratamiento de tus datos para enviar el pedido."] };
  const buyer = cleanBuyer(r.buyer);
  const fields = validateBuyer(buyer, { demo: !ORDERS_ACCEPT_REAL_DATA }) as Record<string, string>;
  if (Object.keys(fields).length) return { ok: false, errors: ["Revisa tus datos."], fields };

  const rawItems = Array.isArray(r.items) ? r.items : null;
  const cart = validateCartInput({ items: rawItems, delivery: buyer.delivery });
  if (!cart.ok) return { ok: false, errors: cart.errors };
  if (cart.items.some(i => REPLACEMENT_KIND[i.id as CartProductId])) return { ok: false, errors: ["Las reposiciones requieren iniciar sesión con la cuenta titular; no se incluyen en pedidos como invitado."] };

  // Diseño de cada línea (por su identificador). Solo productos de Studio lo admiten; se sanea igual que en el carrito.
  const designByKey = new Map<string, unknown>();
  for (const it of rawItems ?? []) if (it && typeof it === "object" && typeof (it as { key?: unknown }).key === "string") designByKey.set((it as { key: string }).key, (it as { design?: unknown }).design);
  const priced = priceCart(cart.items, { delivery: buyer.delivery, commune: buyer.address.commune, deliveryOptions });
  const errors: string[] = [];
  for (const l of priced.lines) {
    const p = purchasability(l.id);
    if (!p.ok) errors.push(`${l.name}: ${p.reason}`);
    errors.push(...l.requirements);
    if (l.personalization?.missing.length) errors.push(`${l.name}: completa ${l.personalization.missing.join(" y ").toLowerCase()}.`);
  }
  if (!priced.lines.length) errors.push("El carrito está vacío.");
  if (!priced.delivery) errors.push("Elige una modalidad de entrega disponible.");
  else if (!priced.delivery.covered) errors.push(`${priced.delivery.label}: tu comuna está fuera de cobertura. Elige otra modalidad.`);
  if (errors.length) return { ok: false, errors };

  const assets = new Map<string, PreparedAsset>();
  const designOf = (id: string, key: string, alt: string) => {
    const raw = designByKey.get(key) ?? designByKey.get(alt);
    return isStudioProduct(id) ? sanitizeStudioDesign(raw) : isLocalProduct(id) ? sanitizeLocalLineDesign(raw) : null;
  };
  const plans = planImages(cart.items.map((it, i) => ({ productId: priced.lines[i].id, options: it.options, design: designOf(priced.lines[i].id, it.key ?? priced.lines[i].key, priced.lines[i].key) })));
  const declaredRaw = new Map<string, unknown>();
  if (Array.isArray(r.images) && r.images.length > ORDER_ASSET_LIMITS.files) errors.push(`Máximo ${ORDER_ASSET_LIMITS.files} imágenes distintas por pedido. Divide el pedido o escríbenos por WhatsApp.`);
  for (const d of Array.isArray(r.images) ? r.images.slice(0, ORDER_ASSET_LIMITS.files) : []) if (d && typeof d === "object" && typeof (d as { ref?: unknown }).ref === "string") declaredRaw.set((d as { ref: string }).ref, d);
  const lines: PreparedLine[] = priced.lines.map((pl, position) => {
    const item = cart.items[position];
    const design = designOf(pl.id, item.key ?? pl.key, pl.key);
    const diagnostics = diagnoseLine(pl.id, item.options, design);
    const slots = isLocalProduct(pl.id) ? localImageSlots(design as LocalDesign | null)
      : (Object.entries((design as StudioDesign | null)?.images ?? {}) as [StudioImageSlot, NonNullable<StudioDesign["images"]>[StudioImageSlot]][]).filter(([, i]) => !!i).map(([slot, img]) => ({ kind: SLOT_KIND[slot], img: img! }));
    for (const { kind, img } of slots) {
      const plan = plans.get(img.id);
      if (plan && diagnostics.requiredRefs.includes(img.id) && !assets.has(img.id)) {
        const declared = cleanDeclaredImage(declaredRaw.get(img.id), plan);
        if (declaredRaw.has(img.id) && !declared) errors.push(`${IMAGE_SLOT_KIND_LABEL[kind]}: archivo no válido.`);
        assets.set(img.id, { ref: img.id, kind, width: img.w, height: img.h, plan, declared, lowResolution: !!declared && declared.width < plan.minWidth });
      }
    }
    return { ...item, key: pl.key, position, design, diagnostics, designReview: isStudioProduct(pl.id) || isLocalProduct(pl.id) ? "PENDING" : "NOT_REQUIRED" };
  });
  // C3b.2 · Límites por pedido (archivos distintos y peso declarado total).
  const files = new Map<string, number>();
  for (const a of assets.values()) if (a.declared) files.set(a.declared.sha256, a.declared.bytes);
  if (assets.size > ORDER_ASSET_LIMITS.files) errors.push(`Máximo ${ORDER_ASSET_LIMITS.files} imágenes distintas por pedido. Divide el pedido o escríbenos por WhatsApp.`);
  if ([...files.values()].reduce((x, y) => x + y, 0) > ORDER_ASSET_LIMITS.totalBytes) errors.push(`Las imágenes del pedido superan ${ORDER_ASSET_LIMITS.totalBytes / 1024 / 1024} MB en total. Divide el pedido o escríbenos por WhatsApp.`);
  if (errors.length) return { ok: false, errors: [...new Set(errors)] };
  return { ok: true, order: { input: { idempotencyKey, items: lines, buyer, consentVersion: ORDER_CONSENT_VERSION, fictitious: !ORDERS_ACCEPT_REAL_DATA }, priced, lines, assets: [...assets.values()] } };
}
