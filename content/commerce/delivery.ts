// B3.2 · Modalidades de entrega CONFIGURABLES. Sin direcciones, transportistas, tarifas, cobertura ni plazos inventados:
// todo valor no aprobado es null. Un costo null significa «por definir», nunca «gratis»: impide un total definitivo.
export type DeliveryMode = "pickup" | "shipping";
export type DeliveryOption = {
  mode: DeliveryMode; label: string; enabled: boolean;
  /** Costo con IVA incluido. null = no definido (no se informa total definitivo). */
  costClp: number | null;
  /** Lugar de retiro / transportista y cobertura / plazo. null = pendiente de definición comercial. */
  location: string | null; carrier: string | null; coverage: string | null; leadTime: string | null;
};

export const DELIVERY_OPTIONS: Readonly<Record<DeliveryMode, DeliveryOption>> = {
  pickup: { mode: "pickup", label: "Retiro presencial", enabled: true, costClp: null, location: null, carrier: null, coverage: null, leadTime: null },
  shipping: { mode: "shipping", label: "Despacho a domicilio", enabled: true, costClp: null, location: null, carrier: null, coverage: null, leadTime: null },
};
export const DELIVERY_PENDING_TEXT = "Por definir";
