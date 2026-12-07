// B3.2 · Datos del comprador para la futura compra como invitado (sin cuenta). Módulo puro, compartido por navegador
// y, en el futuro, por el servidor al crear un pedido real (B3.3+).
// En esta etapa: SOLO datos ficticios (dominios de correo reservados), nunca se envían al servidor ni se guardan
// (ni localStorage ni sessionStorage): viven en memoria de la página y se pierden al salir.
import type { DeliveryMode } from "../../content/commerce/delivery";

export type Address = { street: string; number: string; unit: string; commune: string; region: string };
export type BuyerDraft = {
  name: string; email: string; phone: string;
  delivery: DeliveryMode; address: Address;
  document: "boleta" | "factura";
  invoice: { rut: string; businessName: string; activity: string; address: string };
};
export type BuyerErrors = Partial<Record<string, string>>;

const EMPTY_ADDRESS: Address = { street: "", number: "", unit: "", commune: "", region: "" };
export const EMPTY_BUYER: BuyerDraft = { name: "", email: "", phone: "", delivery: "shipping", address: EMPTY_ADDRESS, document: "boleta", invoice: { rut: "", businessName: "", activity: "", address: "" } };
/** Datos ficticios para la demostración (dominio reservado .invalid, RUT de prueba con dígito verificador válido). */
export const FICTITIOUS_BUYER: BuyerDraft = {
  name: "Persona Ficticia Demo", email: "comprador.demo@ficticio.invalid", phone: "+56 9 0000 0000", delivery: "shipping",
  address: { street: "Calle Ficticia", number: "123", unit: "", commune: "Comuna Ficticia", region: "Región Ficticia" },
  document: "boleta", invoice: { rut: "11.111.111-1", businessName: "Empresa Ficticia SpA", activity: "Giro ficticio", address: "Calle Ficticia 123" },
};

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;
/** Dominios reservados (RFC 2606 / 6761): únicos correos admitidos en la demostración. */
export const isReservedEmailDomain = (email: string) => /@([^@]+\.)?(invalid|test|example)$/i.test(email) || /@example\.(com|net|org)$/i.test(email);
const t = (s: string, max: number) => s.replace(/\s+/g, " ").trim().slice(0, max);

/** RUT chileno: cuerpo numérico y dígito verificador (módulo 11). */
export function isValidRut(raw: string): boolean {
  const s = raw.replace(/[.\s-]/g, "").toUpperCase();
  if (!/^\d{7,8}[\dK]$/.test(s)) return false;
  let sum = 0, mul = 2;
  for (let i = s.length - 2; i >= 0; i--) { sum += Number(s[i]) * mul; mul = mul === 7 ? 2 : mul + 1; }
  const r = 11 - (sum % 11);
  return s.at(-1) === (r === 11 ? "0" : r === 10 ? "K" : String(r));
}

export function validateBuyer(d: BuyerDraft, opts: { demo: boolean }): BuyerErrors {
  const e: BuyerErrors = {};
  if (t(d.name, 80).length < 3) e.name = "Indica tu nombre.";
  if (!EMAIL.test(d.email.trim())) e.email = "Indica un correo válido.";
  else if (opts.demo && !isReservedEmailDomain(d.email.trim())) e.email = "Demostración: usa solo datos ficticios (por ejemplo, nombre@ficticio.invalid).";
  if (!/^\+?\d{8,15}$/.test(d.phone.replace(/[\s().-]/g, ""))) e.phone = "Indica un teléfono válido.";
  if (d.delivery !== "pickup" && d.delivery !== "local" && d.delivery !== "shipping") e.delivery = "Elige una modalidad de entrega.";
  if (d.delivery === "shipping" || d.delivery === "local") {
    if (t(d.address.street, 120).length < 2) e["address.street"] = "Indica la calle.";
    if (!t(d.address.number, 20)) e["address.number"] = "Indica el número.";
    if (t(d.address.commune, 80).length < 2) e["address.commune"] = "Indica la comuna.";
    if (t(d.address.region, 80).length < 2) e["address.region"] = "Indica la región.";
  }
  if (d.document === "factura") {
    if (!isValidRut(d.invoice.rut)) e["invoice.rut"] = "Indica un RUT válido.";
    if (t(d.invoice.businessName, 120).length < 2) e["invoice.businessName"] = "Indica la razón social.";
    if (t(d.invoice.activity, 120).length < 2) e["invoice.activity"] = "Indica el giro.";
    if (t(d.invoice.address, 160).length < 5) e["invoice.address"] = "Indica la dirección de facturación.";
  } else if (d.document !== "boleta") e.document = "Elige el documento.";
  return e;
}
