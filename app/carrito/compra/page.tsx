// B3.2 · Datos de compra como invitado (demostración). Sin pago, pedido ni almacenamiento de datos personales.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SiteShell from "../../../components/site/SiteShell";
import CheckoutView from "../../../components/cart/CheckoutView";
import { CART_DEMO_NOTICE, cartEnabled } from "../../../lib/cart/rules";
import { ordersEnabled } from "../../../lib/orders/rules";
import { ORDER_DEMO_NOTICE } from "../../../lib/orders/public";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Datos de compra (demostración) · SmartNFC", robots: { index: false, follow: false } };

export default function CompraPage() {
  if (!cartEnabled()) notFound();
  const orders = ordersEnabled();
  return <SiteShell cart><CheckoutView notice={orders ? ORDER_DEMO_NOTICE : CART_DEMO_NOTICE} orders={orders} /></SiteShell>;
}
