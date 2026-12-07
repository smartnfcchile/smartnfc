// B3.1/B3.2 · Carrito compartido de SmartNFC Personas y Mascotas. Módulo puro del servidor (sin red ni almacenamiento).
// - Productos habilitados: ÚNICA lista en ./products (por línea). Locales y membresías: preparados, no habilitados.
// - Precios: SOLO del catálogo y del tarifario aprobado. Los tramos por volumen se leen de `volumeTiers` del catálogo
//   (genérico: hoy solo la tarjeta tiene tramos). El navegador envía { id, quantity, options }; nunca precios.
// - Tipo de cobro por línea (pago único / recurrente y naturaleza física o digital) desde el catálogo.
// - Requisitos de compra centralizados en requirementsFor/evaluateRequirements (licencia, titularidad, personalización).
// - Entrega: modalidades configurables; un costo no definido impide informar un total definitivo (nunca «gratis»).
// - Compra efectiva: imposible mientras ONLINE_CHECKOUT_ENABLED sea false. El carrito es de DEMOSTRACIÓN.
import { ONLINE_CHECKOUT_ENABLED, getCatalogEntry, isReserved, taxBreakdown, type CatalogEntry, type CatalogId } from "../commercial/catalog";
import { formatCLP, getPublicOffer, supportOrderPrice, TAX_NOTE } from "../commercial/public-offers";
import { CANTIDAD_COTIZACION_TEXT } from "../../content/flows/personas";
import { DELIVERY_MODES, DELIVERY_OPTIONS, DELIVERY_PENDING_TEXT, DELIVERY_QUOTE_TEXT, coversCommune, isDeliveryMode, type DeliveryMode, type DeliveryOption } from "../../content/commerce/delivery";
import { CART_ENABLED_BY_LINE, CART_MAX_LINES, CART_MAX_QTY, CART_PRODUCT_IDS, REPLACEMENT_KIND, isCartProductId, isMultiLineProduct, lineKeyFor, type CartProductId } from "./products";
import { PERSONALIZATION, cleanPersonalization, personalizationLabels, type PersonalizationValues } from "./personalization";

export { CART_ENABLED_BY_LINE, CART_MAX_LINES, CART_MAX_QTY, CART_PRODUCT_IDS, isCartProductId, type CartProductId };
export type CartLine = "personas" | "mascotas" | "locales";
/** C2b.2 · `key`: identificador de línea (varias líneas de tarjeta con diseños distintos). Opcional: carritos anteriores. */
export type CartItemInput = { id: CartProductId; quantity: number; options?: PersonalizationValues; key?: string };

/** Interruptor del carrito de demostración (interfaz y API). Apagado por defecto. No habilita compras. */
export const cartEnabled = () => process.env.NEXT_PUBLIC_CART_ENABLED === "1";
export const CART_QUOTE_TEXT = `Para ${CANTIDAD_COTIZACION_TEXT} unidades, solicita una cotización.`;
export const CART_DEMO_NOTICE = "Carrito de cotización: no es una compra ni un pedido. Envíanos tu cotización por WhatsApp y te confirmamos disponibilidad, despacho y plazos.";

/** Nombre visible en el carrito. La tarjeta del tarifario es la personalizada; el resto usa el nombre del catálogo. */
const LABEL: Partial<Record<CartProductId, string>> = { CARD: "Tarjeta personalizada", LOCAL_MINI: "Soporte Mini personalizado", LOCAL_STANDARD: "Soporte Standard personalizado", LOCAL_XL: "Soporte XL personalizado" };
/** L3 · Aviso de los soportes: funcionan con Local Pro, que se contrata aparte; comprar el soporte no lo activa ni lo cobra. */
export const LOCAL_PRO_NOTICE = "Funciona con una licencia SmartNFC Local Pro activa, que se contrata por separado. Comprar el soporte no activa ni cobra ninguna suscripción.";
export const cartLabel = (id: CartProductId) => LABEL[id] ?? getCatalogEntry(id).name;

export const ELIGIBILITY: Partial<Record<CartProductId, { requirement: "existing_card" | "existing_pet_tag"; text: string }>> = {
  CARD_REPLACEMENT: { requirement: "existing_card", text: "Solo para reemplazar una tarjeta SmartNFC existente. Requiere iniciar sesión con la cuenta titular del perfil." },
  PET_TAG_REPLACEMENT: { requirement: "existing_pet_tag", text: "Solo para reemplazar una chapita SmartNFC existente. Requiere iniciar sesión con la cuenta del tutor de la mascota." },
};

// ---------- Tipo de cobro ----------
export type ChargeInfo = { type: "one_time" | "recurring"; interval: "month" | "year" | null; nature: "physical" | "digital_service" };
export function chargeOf(e: CatalogEntry): ChargeInfo {
  const p = e.prices.find(x => x.kind === "amount");
  const billing = p && p.kind === "amount" ? p.billing : null;
  return {
    type: billing === "monthly" || billing === "annual" ? "recurring" : "one_time",
    interval: billing === "monthly" ? "month" : billing === "annual" ? "year" : null,
    nature: e.kind === "physical" ? "physical" : "digital_service",
  };
}

// ---------- Disponibilidad y requisitos (punto único) ----------
/**
 * ¿Puede una oferta del catálogo entrar a un flujo de compra efectiva? Solo canal online, carrito, precio público
 * aprobado y disponibilidad confirmada ("available" o "restricted"). Reservadas, suspendidas, pendientes y cotizaciones: no.
 */
export function purchasability(id: CatalogId): { ok: true } | { ok: false; reason: string } {
  const e = getCatalogEntry(id);
  if (isReserved(id) || e.confidentiality !== "public") return { ok: false, reason: "Precio reservado: solo por cotización." };
  if (e.availability === "suspended") return { ok: false, reason: "Producto suspendido." };
  if (e.availability !== "available" && e.availability !== "restricted") return { ok: false, reason: "Sin disponibilidad confirmada." };
  if (e.channel !== "online" || e.purchaseFlow !== "cart") return { ok: false, reason: "No se vende por carrito." };
  if (!e.prices.some(p => p.kind === "amount")) return { ok: false, reason: "Sin precio aprobado." };
  return { ok: true };
}

export type Requirement =
  | { code: "recurring_not_enabled"; text: string }
  | { code: "license"; license: string; text: string }
  | { code: "ownership"; kind: "card" | "pet"; text: string }
  | { code: "personalization_pending"; text: string };

/** Requisitos de compra de un producto. Fuente única para el carrito y el futuro pedido. */
export function requirementsFor(id: CatalogId): Requirement[] {
  const e = getCatalogEntry(id);
  const out: Requirement[] = [];
  if (chargeOf(e).type === "recurring") out.push({ code: "recurring_not_enabled", text: "Las membresías recurrentes aún no se venden en línea." });
  if (e.requiresLicense) out.push({ code: "license", license: e.requiresLicense, text: `Requiere una licencia ${e.requiresLicense === "LOCAL_PRO" ? "Local Pro" : e.requiresLicense} activa.` });
  if (isCartProductId(id) && REPLACEMENT_KIND[id]) out.push({ code: "ownership", kind: REPLACEMENT_KIND[id]!, text: ELIGIBILITY[id]!.text });
  if (isCartProductId(id) && PERSONALIZATION[id]?.blocksPurchase) out.push({ code: "personalization_pending", text: "Personalización pendiente de especificación comercial." });
  return out;
}

/** Contexto verificado SOLO en servidor (sesión): unidades cuya titularidad se comprobó. Licencias: aún no evaluadas. */
export type RequirementContext = { ownershipVerified?: Partial<Record<"card" | "pet", boolean>> };
export function evaluateRequirements(id: CatalogId, ctx: RequirementContext = {}): string[] {
  return requirementsFor(id).flatMap(r => {
    if (r.code === "ownership") return ctx.ownershipVerified?.[r.kind] ? [] : [`${cartLabelSafe(id)}: falta verificar la titularidad.`];
    // L3 · En un producto físico (soporte) la licencia es para FUNCIONAR, no para comprar: se informa, no bloquea.
    if (r.code === "license") return getCatalogEntry(id).kind === "physical" ? [] : [`${cartLabelSafe(id)}: ${r.text} (verificación no implementada).`];
    return [`${cartLabelSafe(id)}: ${r.text}`];
  });
}
const cartLabelSafe = (id: CatalogId) => (isCartProductId(id) ? cartLabel(id) : getCatalogEntry(id).name);

// ---------- Validación de entrada ----------
/** D1 · `commune`: solo para la cobertura del despacho local (no se guarda ni se registra). */
export type CartValidation = { ok: true; items: CartItemInput[]; delivery: DeliveryMode | null; commune: string | null } | { ok: false; errors: string[] };

/** Valida en servidor lo enviado por el navegador. Ignora cualquier campo distinto de id, quantity, options y delivery. */
export function validateCartInput(raw: unknown): CartValidation {
  const r = (raw && typeof raw === "object" ? raw : {}) as { items?: unknown; delivery?: unknown; commune?: unknown };
  const list = r.items;
  if (!Array.isArray(list)) return { ok: false, errors: ["Carrito no válido."] };
  if (list.length > CART_MAX_LINES) return { ok: false, errors: [`Demasiadas líneas: máximo ${CART_MAX_LINES}.`] };
  if (r.delivery !== undefined && r.delivery !== null && !isDeliveryMode(r.delivery)) return { ok: false, errors: ["Modalidad de entrega no válida."] };
  // C2b.2 · La tarjeta admite varias líneas (diseños distintos), cada una con su identificador. El resto de los productos
  // se fusiona por producto, como antes. El tope de unidades se aplica al TOTAL de cada producto.
  const lines: Required<CartItemInput>[] = [];
  const used = new Set<string>();
  const errors: string[] = [];
  for (const it of list) {
    const x = (it && typeof it === "object" ? it : {}) as { id?: unknown; quantity?: unknown; options?: unknown; key?: unknown };
    if (!isCartProductId(x.id)) { errors.push("Producto no disponible en el carrito."); continue; }
    if (typeof x.quantity !== "number" || !Number.isInteger(x.quantity) || x.quantity < 1) { errors.push(`Cantidad no válida para ${cartLabel(x.id)}.`); continue; }
    const options = cleanPersonalization(x.id, x.options).values;
    const prev = isMultiLineProduct(x.id) ? undefined : lines.find(l => l.id === x.id);
    if (prev) { prev.quantity += x.quantity; prev.options = { ...options, ...prev.options }; }
    else lines.push({ id: x.id, quantity: x.quantity, options, key: lineKeyFor(x.id, x.key, used) });
  }
  for (const [id, total] of totalsById(lines)) if (total > CART_MAX_QTY) errors.push(`${cartLabel(id)}: máximo ${CART_MAX_QTY} unidades en total. ${CART_QUOTE_TEXT}`);
  if (errors.length) return { ok: false, errors };
  const order = (id: CartProductId) => CART_PRODUCT_IDS.indexOf(id);
  const commune = typeof r.commune === "string" ? r.commune.replace(/\s+/g, " ").trim().slice(0, 80) || null : null;
  return { ok: true, delivery: (r.delivery as DeliveryMode | undefined) ?? null, commune, items: lines.map((l, i) => [l, i] as const).sort((a, b) => order(a[0].id) - order(b[0].id) || a[1] - b[1]).map(([l]) => l) };
}

/** Unidades totales por producto: base del tramo por volumen (todas las líneas de tarjeta suman; las reposiciones son otro producto). */
export function totalsById(items: readonly { id: CartProductId; quantity: number }[]): Map<CartProductId, number> {
  const m = new Map<CartProductId, number>();
  for (const i of items) m.set(i.id, (m.get(i.id) ?? 0) + i.quantity);
  return m;
}

// ---------- Cálculo ----------
/** Precio unitario según los tramos del catálogo (precio del tramo a todas las unidades); sin tramos, precio base. */
export function unitPriceFor(e: CatalogEntry, quantity: number): { unitClp: number; baseClp: number; tier: { min: number; max: number | null } | null; next: { min: number; unitClp: number } | null } {
  const p = e.prices.find(x => x.kind === "amount");
  if (!p || p.kind !== "amount") throw new Error(`Sin precio aprobado: ${e.id}`);
  if (!e.volumeTiers.length) return { unitClp: p.amountClp, baseClp: p.amountClp, tier: null, next: null };
  const t = e.volumeTiers.find(v => quantity >= v.min && (v.max === null || quantity <= v.max));
  if (!t || t.unitClp === null) throw new RangeError("Cantidad sujeta a cotización.");
  const base = e.volumeTiers[0].unitClp ?? p.amountClp;
  const n = e.volumeTiers.find(v => v.min > quantity && v.unitClp !== null);
  return { unitClp: t.unitClp, baseClp: base, tier: { min: t.min, max: t.max }, next: n ? { min: n.min, unitClp: n.unitClp! } : null };
}

export type PricedLine = {
  id: CartProductId; key: string; name: string; line: CartLine; quantity: number; charge: ChargeInfo;
  unitClp: number; subtotalClp: number; discountClp: number; unitText: string; subtotalText: string; discountText: string | null;
  tier?: { min: number; max: number | null; next: { min: number; unitClp: number; unitText: string } | null };
  personalization: { options: PersonalizationValues; labels: string[]; missing: string[]; pending: readonly string[] } | null;
  eligibility?: string; requirements: string[];
  /** L3 · Packs Mini aplicados sobre el total de soportes Mini del carrito (aunque tengan diseños distintos). */
  pack?: string; notice?: string;
};
export type PricedCart = {
  mode: "demo"; checkoutEnabled: boolean; checkoutReady: boolean; blockers: string[];
  lines: PricedLine[]; itemCount: number;
  productsSubtotalClp: number; productsSubtotalText: string; discountClp: number; discountText: string | null;
  delivery: { mode: DeliveryMode; label: string; costClp: number | null; costText: string; location: string | null; carrier: string | null; coverage: string | null; leadTime: string | null; hours?: string | null; covered?: boolean } | null;
  /** D1 · Modalidades habilitadas (configuración vigente) para elegir en el checkout. Datos públicos: sin datos del comprador. */
  deliveryChoices: { mode: DeliveryMode; label: string; costText: string; location: string | null; hours: string | null; leadTime: string | null; communes: string[] }[];
  /** Total definitivo: solo cuando todos los importes (incluido el costo de entrega) están definidos. */
  totalClp: number | null; totalText: string | null;
  tax: { base: "products" | "total"; netText: string; ivaText: string; note: typeof TAX_NOTE };
  shippingNote: string; notice: string;
  /** Compatibilidad B3.1: total de productos. */
  totalProductsText: string;
};

export function priceCart(items: readonly CartItemInput[], opts: { delivery?: DeliveryMode | null; commune?: string | null; ctx?: RequirementContext; deliveryOptions?: Readonly<Record<DeliveryMode, DeliveryOption>> } = {}): PricedCart {
  const deliveryOptions = opts.deliveryOptions ?? DELIVERY_OPTIONS;
  const totals = totalsById(items);
  const used = new Set<string>();
  // L3 · Packs Mini: combinación de menor costo (Pack 5, Pack 3, unidades) para el TOTAL de Mini; el ahorro se reparte
  // entre las líneas Mini en proporción a sus unidades (el resto, en la última), así cada línea muestra su parte.
  const miniTotal = totals.get("LOCAL_MINI") ?? 0;
  const miniOrder = miniTotal ? supportOrderPrice({ mini: miniTotal }) : null;
  const miniBase = unitPriceFor(getCatalogEntry("LOCAL_MINI"), 1).baseClp;
  let miniSaving = miniOrder ? miniTotal * miniBase - miniOrder.totalClp : 0, miniLeft = miniTotal;
  const packText = miniOrder?.lines.filter(l => l.id !== "LOCAL_MINI").map(l => `${l.quantity} × ${getCatalogEntry(l.id).name}`).join(" + ") || undefined;
  const lines: PricedLine[] = items.map(({ id, quantity, options, key }) => {
    const e = getCatalogEntry(id);
    // C2b.2 · El tramo se elige con el total del producto y se aplica a cada línea.
    const u = unitPriceFor(e, totals.get(id) ?? quantity);
    let packDiscount = 0;
    if (id === "LOCAL_MINI" && miniSaving > 0) { packDiscount = miniLeft === quantity ? miniSaving : Math.floor((miniSaving * quantity) / miniLeft); miniSaving -= packDiscount; miniLeft -= quantity; }
    const subtotalClp = u.unitClp * quantity - packDiscount;
    const discountClp = (u.baseClp - u.unitClp) * quantity + packDiscount;
    const spec = PERSONALIZATION[id];
    const perso = spec ? cleanPersonalization(id, options ?? {}) : null;
    return {
      id, key: lineKeyFor(id, key, used), name: cartLabel(id), line: e.line as CartLine, quantity, charge: chargeOf(e),
      unitClp: u.unitClp, subtotalClp, discountClp, unitText: formatCLP(u.unitClp), subtotalText: formatCLP(subtotalClp), discountText: discountClp > 0 ? formatCLP(discountClp) : null,
      ...(u.tier ? { tier: { ...u.tier, next: u.next ? { ...u.next, unitText: formatCLP(u.next.unitClp) } : null } } : {}),
      personalization: spec && perso ? { options: perso.values, labels: personalizationLabels(id, perso.values), missing: perso.missing, pending: spec.pending } : null,
      ...(ELIGIBILITY[id] ? { eligibility: ELIGIBILITY[id]!.text } : {}),
      requirements: evaluateRequirements(id, opts.ctx),
      ...(id === "LOCAL_MINI" && packText ? { pack: `Pack aplicado al total de ${miniTotal} Mini: ${packText}` } : {}),
      ...(e.requiresLicense && e.kind === "physical" ? { notice: LOCAL_PRO_NOTICE } : {}),
    };
  });
  const productsSubtotalClp = lines.reduce((a, l) => a + l.subtotalClp, 0);
  const discountClp = lines.reduce((a, l) => a + l.discountClp, 0);
  const d = opts.delivery ? deliveryOptions[opts.delivery] : null;
  // D1 · Despacho local: tarifa fija solo dentro de las comunas cubiertas (fuera de cobertura no hay costo ni total).
  const covered = d?.mode === "local" ? coversCommune(d, opts.commune) : true;
  const costText = (o: DeliveryOption) => (o.mode === "shipping" && o.costClp === null ? DELIVERY_QUOTE_TEXT : o.costClp === null ? DELIVERY_PENDING_TEXT : o.costClp === 0 ? "Gratis" : formatCLP(o.costClp));
  const delivery = d && d.enabled ? { mode: d.mode, label: d.label, costClp: covered ? d.costClp : null, costText: covered ? costText(d) : "Fuera de cobertura", location: d.location, carrier: d.carrier, coverage: d.coverage, leadTime: d.leadTime, hours: d.hours ?? null, covered } : null;
  const deliveryChoices = DELIVERY_MODES.map(m => deliveryOptions[m]).filter(o => o.enabled).map(o => ({ mode: o.mode, label: o.label, costText: costText(o), location: o.location, hours: o.hours ?? null, leadTime: o.leadTime, communes: [...(o.communes ?? [])] }));
  const totalClp = delivery && delivery.costClp !== null ? productsSubtotalClp + delivery.costClp : null;
  const t = taxBreakdown(totalClp ?? productsSubtotalClp);

  const blockers: string[] = [];
  if (!ONLINE_CHECKOUT_ENABLED) blockers.push("La compra en línea aún no está habilitada.");
  if (!lines.length) blockers.push("El carrito está vacío.");
  for (const l of lines) {
    const p = purchasability(l.id);
    if (!p.ok) blockers.push(`${l.name}: ${p.reason}`);
    blockers.push(...l.requirements);
    if (l.personalization?.missing.length) blockers.push(`${l.name}: completa ${l.personalization.missing.join(" y ").toLowerCase()}.`);
  }
  if (!delivery) blockers.push("Elige una modalidad de entrega.");
  else if (!delivery.covered) blockers.push(`${delivery.label}: la comuna indicada está fuera de cobertura.`);
  else if (delivery.costClp === null) blockers.push(`${delivery.label}: costo por definir. El costo debe informarse antes de confirmar la compra.`);
  if (delivery && delivery.mode === "pickup" && !delivery.location) blockers.push("Retiro presencial: lugar de retiro por definir.");

  return {
    mode: "demo", checkoutEnabled: ONLINE_CHECKOUT_ENABLED, checkoutReady: blockers.length === 0, blockers,
    lines, itemCount: lines.reduce((a, l) => a + l.quantity, 0),
    productsSubtotalClp, productsSubtotalText: formatCLP(productsSubtotalClp), discountClp, discountText: discountClp > 0 ? formatCLP(discountClp) : null,
    delivery, deliveryChoices, totalClp, totalText: totalClp === null ? null : formatCLP(totalClp),
    tax: { base: totalClp === null ? "products" : "total", netText: formatCLP(t.netClp), ivaText: formatCLP(t.ivaClp), note: TAX_NOTE },
    shippingNote: getPublicOffer("SHIPPING").conditions[0], notice: CART_DEMO_NOTICE, totalProductsText: formatCLP(productsSubtotalClp),
  };
}
