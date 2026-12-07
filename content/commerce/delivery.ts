// B3.2/D1 · Modalidades de entrega CONFIGURABLES. Sin direcciones, transportistas, tarifas, cobertura ni plazos inventados:
// todo valor no aprobado es null. Un costo null significa «por definir», nunca «gratis»: impide un total definitivo.
// D1 · Tres modalidades: retiro presencial (gratis), despacho local (tarifa fija por comunas cubiertas) y despacho
// nacional (cotizado por SmartNFC después del pedido). «shipping» es el despacho nacional (compatible con pedidos C3a).
// Los valores reales se configuran en Superadmin (CommerceDeliverySetting). Sin configuración: retiro y local
// deshabilitados; el despacho nacional queda disponible solo como «por cotizar» (comportamiento previo a D1).
export type DeliveryMode = "pickup" | "local" | "shipping";
export const DELIVERY_MODES: readonly DeliveryMode[] = ["pickup", "local", "shipping"];
export const isDeliveryMode = (v: unknown): v is DeliveryMode => typeof v === "string" && (DELIVERY_MODES as readonly string[]).includes(v);
export type DeliveryOption = {
  mode: DeliveryMode; label: string; enabled: boolean;
  /** Costo con IVA incluido. null = no definido (no se informa total definitivo). */
  costClp: number | null;
  /** Lugar de retiro / transportista y cobertura / plazo. null = pendiente de definición comercial. */
  location: string | null; carrier: string | null; coverage: string | null; leadTime: string | null;
  /** D1 · Horario de retiro y comunas del despacho local (vacío = sin cobertura). */
  hours?: string | null; communes?: readonly string[];
};

export const DELIVERY_LABELS: Record<DeliveryMode, string> = { pickup: "Retiro presencial", local: "Despacho local", shipping: "Despacho nacional" };
export const DELIVERY_OPTIONS: Readonly<Record<DeliveryMode, DeliveryOption>> = {
  pickup: { mode: "pickup", label: DELIVERY_LABELS.pickup, enabled: false, costClp: 0, location: null, carrier: null, coverage: null, leadTime: null, hours: null },
  local: { mode: "local", label: DELIVERY_LABELS.local, enabled: false, costClp: null, location: null, carrier: null, coverage: null, leadTime: null, communes: [] },
  shipping: { mode: "shipping", label: DELIVERY_LABELS.shipping, enabled: true, costClp: null, location: null, carrier: null, coverage: null, leadTime: null },
};
export const DELIVERY_PENDING_TEXT = "Por definir";
export const DELIVERY_QUOTE_TEXT = "Por cotizar";
/** Comparación de comunas sin mayúsculas, tildes ni espacios repetidos. */
export const communeKey = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
export const coversCommune = (o: Pick<DeliveryOption, "communes">, commune: string | null | undefined) => !!commune && (o.communes ?? []).some(c => communeKey(c) === communeKey(commune));
