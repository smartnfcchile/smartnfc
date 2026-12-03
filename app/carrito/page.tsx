// B3.1 · Carrito de demostración compartido (Personas y Mascotas). Sin compra, pedido, pago ni datos personales.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SiteShell from "../../components/site/SiteShell";
import CartView from "../../components/cart/CartView";
import { CART_DEMO_NOTICE, CART_QUOTE_TEXT, cartEnabled } from "../../lib/cart/rules";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Carrito de demostración · SmartNFC", robots: { index: false, follow: false } };

export default function CarritoPage() {
  if (!cartEnabled()) notFound();
  return (
    <SiteShell cart>
      <CartView notice={CART_DEMO_NOTICE} quoteText={CART_QUOTE_TEXT} />
    </SiteShell>
  );
}
