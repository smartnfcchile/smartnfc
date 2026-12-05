// Catálogo comercial centralizado (Etapa 2). Capa de LECTURA sobre `public-offers.ts`: no duplica montos ni
// cambia los vigentes. Las landings leen de aquí; actualizar un precio = editar la fuente, nunca una página.
//
// Tres ejes independientes:
//  1. Disponibilidad comercial (`availability`): si se puede ofrecer hoy. Sale de la oferta o es `pending_approval`.
//  2. Canal de venta (`channel`): `online` (Personas, Mascotas) o `quote` (Locales, Empresas, Soluciones NFC).
//  3. Estado funcional (`functional`): si el producto opera en producción.
// Reglas:
//  - Una oferta `pending_approval` NUNCA expone monto (se muestra "Precio por confirmar").
//  - Costos internos (p. ej. costo de chip de Soluciones) no existen en esta capa ni se importan.
//  - La compra online no existe: `salesAction` devuelve "request" mientras `ONLINE_CHECKOUT_ENABLED` sea false.
//  - `purchaseFlow: "cart"` solo marca elegibilidad futura (Personas, Mascotas); no habilita ninguna compra.
//
// Tarifario vigente: tarifario:2026-12-02 (B1.3), registrado en `source` de cada PriceLine. Sin duplicar montos:
//  - Montos de licencias y productos físicos base → `lib/entitlements/catalog.ts` (DIGITAL_CATALOG / PHYSICAL_CATALOG).
//  - Montos comerciales aprobados que no son licencias (tramos, packs, reposición) → constantes de `public-offers.ts`.
//  - Al aprobarse un ítem PENDING: agregarlo a PUBLIC_OFFERS con su `source` ("tarifario:AAAA-MM-DD") y quitarlo de
//    PENDING (una prueba impide que un id exista en ambos). Tramos → VOLUME_TIERS; variantes → VARIANTS.
import { CARD_VOLUME_TIERS, IVA_RATE, PUBLIC_OFFERS, TAX_NOTE, formatCLP, netFromGrossClp, type Billing, type PublicOffer, type PublicOfferId } from "./public-offers";

export type CommercialLine = "personas" | "mascotas" | "locales" | "empresas" | "soluciones" | "transversal";
export type SalesChannel = "online" | "quote";
export type FunctionalState = "operational" | "unverified";
export type CatalogAvailability = PublicOffer["availability"] | "pending_approval";
export type ChargeType = "one_time" | "membership" | "implementation" | "recurring_service" | "quote";
export type TaxBasis = "gross" | "net";
export type Review = "standard" | "commercial_review";

/** Interruptor único de compra online. Sigue en false hasta integrar pasarela, pedidos y facturación (autorización aparte). */
export const ONLINE_CHECKOUT_ENABLED = false as boolean;
export const EXISTING_CLIENTS_NOTE = "Las condiciones de los clientes existentes no cambian con este catálogo.";

/** Sin ofertas pendientes desde el tarifario:2026-12-02 (B1.3). El mecanismo se conserva para futuras altas. */
export type PendingId = never;
/** Soluciones y programas de precio RESERVADO (B1.2): se cotizan caso a caso y nunca exponen montos públicos. */
export type ReservedId = "PET_PARTNER" | "SOL_UV" | "SOL_EXTINTORES" | "SOL_ACTIVOS" | "SOL_TURISMO" | "SOL_SEGURIDAD" | "SOL_CORPORATIVAS" | "SOL_LLAVEROS" | "SOL_CAMPANAS" | "PARTNER_PROGRAMS";
export type CatalogId = PublicOfferId | PendingId | ReservedId;

type Meta = { line: CommercialLine; channel: SalesChannel; functional: FunctionalState; review: Review };
const M = (line: CommercialLine, channel: SalesChannel, review: Review = "standard", functional: FunctionalState = "operational"): Meta => ({ line, channel, functional, review });

const META: Record<PublicOfferId, Meta> = {
  CARD: M("personas", "online"), CARD_REPLACEMENT: M("personas", "online"), CARD_ADDITIONAL: M("personas", "online"),
  EMPRESAS_PRO: M("personas", "online"),
  PET_TAG: M("mascotas", "online"), PET_TAG_CUSTOM: M("mascotas", "online"), PET_TAG_REPLACEMENT: M("mascotas", "online"),
  // L3 (decisión comercial): los soportes de acrílico se venden en línea (pedido sin pago, confirmación manual).
  // Los packs son precios del carrito sobre el total de Mini; Local Pro sigue por cotización y nunca se activa con la compra.
  LOCAL_MINI: M("locales", "online"), LOCAL_STANDARD: M("locales", "online"), LOCAL_XL: M("locales", "online"),
  PACK_3_MINI: M("locales", "quote"), PACK_5_MINI: M("locales", "quote"), LOCAL_PRO: M("locales", "quote"),
  EMPRESAS_TEAM_5: M("empresas", "quote"), EMPRESAS_TEAM_10: M("empresas", "quote"), EMPRESAS_TEAM_25: M("empresas", "quote"),
  EMPRESAS_TEAM_26_PLUS: M("empresas", "quote", "commercial_review"),
  INSTALLATION: M("transversal", "quote", "commercial_review"), SHIPPING: M("transversal", "quote"),
};

/** Ofertas sin valor aprobado: existen para estructurar las landings, pero NO tienen monto. */
type Pending = { id: PendingId; name: string; kind: PublicOffer["kind"]; charge: ChargeType; summary: string } & Meta;
const PENDING: readonly Pending[] = [];

/**
 * Precio RESERVADO (política B1.2): cotización individual. Esta capa pública no contiene ni puede contener montos,
 * valores "desde", referencias, costos de implementación, tarifas por dispositivo, membresías ni descuentos de estas
 * ofertas. Las condiciones internas viven fuera de `lib/commercial`, en módulos que ninguna página pública importa.
 */
type Reserved = { id: ReservedId; name: string; summary: string } & Meta;
const Q = (line: CommercialLine, functional: FunctionalState = "unverified") => M(line, "quote", "commercial_review", functional);
const RESERVED: readonly Reserved[] = [
  { id: "SOL_UV", name: "Prevención de radiación UV", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_EXTINTORES", name: "Control de extintores", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_ACTIVOS", name: "Identificación de activos", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_TURISMO", name: "Turismo inteligente", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_SEGURIDAD", name: "Seguridad ciudadana", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_CORPORATIVAS", name: "Soluciones corporativas personalizadas", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_LLAVEROS", name: "Llaveros multicampaña", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "SOL_CAMPANAS", name: "Nuevas campañas NFC", summary: "Cotización personalizada según el proyecto.", ...Q("soluciones") },
  { id: "PET_PARTNER", name: "Programa para veterinarias y pet shops", summary: "Condiciones sujetas a evaluación comercial.", ...Q("mascotas", "operational") },
  { id: "PARTNER_PROGRAMS", name: "Programas para distribuidores y grandes clientes", summary: "Condiciones sujetas a evaluación comercial.", ...Q("transversal", "operational") },
];

const CHARGE_BY_BILLING: Record<Billing, ChargeType> = { one_time: "one_time", monthly: "membership", annual: "membership", quote: "quote" };

export type PriceView =
  | { kind: "amount"; billing: Billing; charge: ChargeType; amountClp: number; text: string; unit: string; taxBasis: TaxBasis; taxLabel: string; netReferenceClp?: number }
  | { kind: "quote"; charge: ChargeType; text: "Cotización" }
  | { kind: "pending"; charge: ChargeType; text: "Precio por confirmar" };

// ---------- Entrega B1: estructura comercial (SKU, variantes, tramos, categorías) ----------
// Todo se DERIVA de las fuentes existentes: ningún monto, producto ni variante nuevo se declara aquí.

/** Categoría comercial de la oferta (para carrito, cotizadores y administración). */
export type OfferCategory = "product" | "replacement" | "membership" | "implementation" | "service" | "project";
/** Atributos físicos. Solo se completan con datos ya aprobados (hoy: formato y material de los soportes Local). */
export type OfferAttributes = { color?: string; material?: string; format?: string; units?: number };
/** Variante vendible de una oferta. Lista vacía = sin variantes aprobadas (no se inventan). */
export type OfferVariant = { sku: string; name: string; attributes: OfferAttributes; available: boolean };
/** Tramo por volumen: `unitClp` null = cotización. `max` null = sin tope. */
export type VolumeTier = { min: number; max: number | null; unitClp: number | null };
/** Cómo se adquiere: carrito (futuro, solo canal online), solicitud asistida o cotización con evaluación. */
export type PurchaseFlow = "cart" | "request" | "quote";

const LINE_CODE: Record<CommercialLine, string> = { personas: "PER", mascotas: "PET", locales: "LOC", empresas: "EMP", soluciones: "SOL", transversal: "SRV" };
/** SKU estable y determinista a partir de la línea y el id (no depende del orden ni de los precios). */
export const skuFor = (line: CommercialLine, id: string) => `SNFC-${LINE_CODE[line]}-${id.replace(/_/g, "-")}`;

/** Tramos aprobados, leídos de su única fuente (public-offers). Solo la tarjeta tiene tramos en el tarifario vigente. */
const VOLUME_TIERS: Partial<Record<CatalogId, readonly VolumeTier[]>> = { CARD: CARD_VOLUME_TIERS };
/** Variantes con atributos aprobados. Las chapitas estándar/personalizada son ofertas propias (sin atributos inventados). */
const VARIANTS: Partial<Record<CatalogId, readonly Omit<OfferVariant, "sku">[]>> = {};

export type CatalogEntry = {
  id: CatalogId; name: string; line: CommercialLine; channel: SalesChannel; functional: FunctionalState; review: Review;
  availability: CatalogAvailability; kind: PublicOffer["kind"]; prices: readonly PriceView[]; conditions: readonly string[];
  /** Descuentos por volumen: `pending` = sin valores aprobados (no se publican). */
  volume: "none" | "defined" | "pending";
  sku: string;
  category: OfferCategory;
  attributes: OfferAttributes;
  variants: readonly OfferVariant[];
  volumeTiers: readonly VolumeTier[];
  /** Proyecto o condición sujeta a evaluación comercial antes de cualquier precio. */
  requiresEvaluation: boolean;
  /** Oferta que requiere una licencia activa para funcionar (soportes Local). */
  requiresLicense?: string;
  purchaseFlow: PurchaseFlow;
  /** `reserved`: precio solo por cotización individual (política B1.2). */
  confidentiality: "public" | "reserved";
};

function categoryOf(id: CatalogId, kind: PublicOffer["kind"], charge: ChargeType, review: Review): OfferCategory {
  if (id === "CARD_REPLACEMENT" || id === "PET_TAG_REPLACEMENT") return "replacement";
  if (id === "INSTALLATION") return "implementation";
  if (charge === "membership") return "membership";
  if (kind === "service") return review === "commercial_review" ? "project" : "service";
  return "product";
}
function structure(id: CatalogId, line: CommercialLine, channel: SalesChannel, review: Review, category: OfferCategory, attributes: OfferAttributes) {
  const sku = skuFor(line, id);
  return {
    sku, category, attributes,
    variants: (VARIANTS[id] ?? []).map((v, i) => ({ ...v, sku: `${sku}-V${i + 1}` })),
    volumeTiers: VOLUME_TIERS[id] ?? [],
    requiresEvaluation: review === "commercial_review",
    purchaseFlow: (channel === "online" && category !== "membership" ? "cart" : review === "commercial_review" || channel === "quote" ? "quote" : "request") as PurchaseFlow,
  };
}

/** Desglose IVA de un monto con IVA incluido (los montos públicos son brutos). No cambia qué se muestra en cada landing. */
export function taxBreakdown(grossClp: number): { grossClp: number; netClp: number; ivaClp: number; rate: number } {
  const netClp = netFromGrossClp(grossClp);
  return { grossClp, netClp, ivaClp: grossClp - netClp, rate: IVA_RATE };
}

function fromOffer(o: PublicOffer): CatalogEntry {
  const m = META[o.id as PublicOfferId];
  const prices: PriceView[] = o.prices.map(p => p.amountClp === null
    ? { kind: "quote", charge: "quote", text: "Cotización" }
    : { kind: "amount", billing: p.billing, charge: CHARGE_BY_BILLING[p.billing], amountClp: p.amountClp, text: formatCLP(p.amountClp), unit: p.unit, taxBasis: "gross", taxLabel: TAX_NOTE,
        ...(m.line === "empresas" ? { netReferenceClp: netFromGrossClp(p.amountClp) } : {}) });
  const charge = prices[0]?.charge ?? "quote";
  const attributes: OfferAttributes = o.physical ? { format: o.physical.size, material: o.physical.material, units: o.physical.units } : {};
  return { id: o.id as CatalogId, name: o.name, line: m.line, channel: m.channel, functional: m.functional, review: m.review,
    availability: o.availability, kind: o.kind, prices, conditions: o.conditions, volume: o.id === "CARD" ? "defined" : "none",
    ...(o.requiresLicense ? { requiresLicense: o.requiresLicense } : {}), confidentiality: "public",
    ...structure(o.id as CatalogId, m.line, m.channel, m.review, categoryOf(o.id as CatalogId, o.kind, charge, m.review), attributes) };
}
function fromPending(p: Pending): CatalogEntry {
  return { id: p.id, name: p.name, line: p.line, channel: p.channel, functional: p.functional, review: p.review, availability: "pending_approval", kind: p.kind,
    prices: [{ kind: "pending", charge: p.charge, text: "Precio por confirmar" }], conditions: [p.summary], volume: "pending", confidentiality: "public",
    ...structure(p.id, p.line, p.channel, p.review, categoryOf(p.id, p.kind, p.charge, p.review), {}) };
}

function fromReserved(r: Reserved): CatalogEntry {
  return { id: r.id, name: r.name, line: r.line, channel: r.channel, functional: r.functional, review: r.review, availability: "quote", kind: "service",
    prices: [{ kind: "quote", charge: "quote", text: "Cotización" }], conditions: [r.summary], volume: "none", confidentiality: "reserved",
    ...structure(r.id, r.line, r.channel, r.review, "project", {}) };
}

export const CATALOG: readonly CatalogEntry[] = [...(PUBLIC_OFFERS as readonly PublicOffer[]).map(fromOffer), ...PENDING.map(fromPending), ...RESERVED.map(fromReserved)];
/** Ids de precio reservado: cotización individual, sin montos públicos. */
export const RESERVED_IDS: readonly ReservedId[] = RESERVED.map(r => r.id);
export const isReserved = (id: CatalogId) => (RESERVED_IDS as readonly string[]).includes(id);

export function getCatalogEntry(id: CatalogId): CatalogEntry {
  const e = CATALOG.find(x => x.id === id);
  if (!e) throw new Error(`Oferta inexistente en el catálogo: ${id}`);
  return e;
}
export const catalogByLine = (line: CommercialLine) => CATALOG.filter(e => e.line === line);

// ---------- D16 (B1.4): etapas comerciales separadas ----------
/**
 * Reapertura de altas por línea. Solo la dirección comercial la autoriza; mientras sea false, Equipo y Local Pro
 * publican precios y reciben solicitudes, pero no se contratan. Activar una licencia sigue siendo manual (SUPERADMIN).
 */
export const SIGNUPS_REOPENED: Readonly<Record<"EMPRESAS_TEAM" | "LOCAL_PRO", boolean>> = { EMPRESAS_TEAM: false, LOCAL_PRO: false };
export type CommercialStages = {
  /** El monto aprobado se muestra públicamente. */
  pricesPublished: boolean;
  /** Se pueden registrar solicitudes comerciales (sin activar servicios ni cobrar). */
  requestsOpen: boolean;
  /** Contratación efectiva: requiere checkout online o reapertura autorizada. Hoy, siempre false. */
  contractingOpen: boolean;
  /** Las licencias solo se activan manualmente desde SUPERADMIN; el catálogo nunca activa nada. */
  licenseActivation: "manual_superadmin";
};
const reopenKey = (id: CatalogId) => (id.startsWith("EMPRESAS_TEAM") ? "EMPRESAS_TEAM" : id === "LOCAL_PRO" ? "LOCAL_PRO" : null);
export function commercialStages(id: CatalogId): CommercialStages {
  const e = getCatalogEntry(id);
  const key = reopenKey(id);
  const suspended = e.availability === "suspended" && !(key && SIGNUPS_REOPENED[key]);
  return {
    pricesPublished: e.confidentiality === "public" && e.prices.some(p => p.kind === "amount"),
    requestsOpen: true,
    contractingOpen: ONLINE_CHECKOUT_ENABLED && !suspended && salesAction(id) === "checkout",
    licenseActivation: "manual_superadmin",
  };
}

/** Acción comercial permitida hoy: "checkout" solo si el canal es online, el valor está aprobado y existe compra online. */
export function salesAction(id: CatalogId): "checkout" | "request" | "quote" {
  const e = getCatalogEntry(id);
  if (e.channel === "quote" || e.review === "commercial_review") return "quote";
  const approved = e.availability !== "pending_approval" && e.availability !== "suspended" && e.availability !== "quote";
  return ONLINE_CHECKOUT_ENABLED && e.channel === "online" && approved ? "checkout" : "request";
}
