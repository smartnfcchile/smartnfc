// B3.2 · Datos de compra como invitado (demostración). Sin pago, pedido ni almacenamiento de datos personales.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SiteShell from "../../../components/site/SiteShell";
import CheckoutView from "../../../components/cart/CheckoutView";
import { CART_DEMO_NOTICE, cartEnabled } from "../../../lib/cart/rules";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Datos de compra (demostración) · SmartNFC", robots: { index: false, follow: false } };

export default function CompraPage() {
  if (!cartEnabled()) notFound();
  return <SiteShell cart><CheckoutView notice={CART_DEMO_NOTICE} /></SiteShell>;
}
