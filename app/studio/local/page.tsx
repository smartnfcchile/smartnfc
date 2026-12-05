// L2 · SmartNFC Studio Local (/studio/local): diseño de soportes de acrílico Mini, Standard y XL sin cuenta.
// Diseño en el navegador y, desde L3, «Agregar al carrito» (pedido sin pago, confirmación manual). Precios desde el catálogo vigente.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SiteShell from "../../../components/site/SiteShell";
import StudioLocal from "../../../components/studio/StudioLocal";
import { cartEnabled } from "../../../lib/cart/rules";
import { PACK_3_MINI_CLP, PACK_5_MINI_CLP, formatCLP, priceOf } from "../../../lib/commercial/public-offers";
import { demoQrUrl } from "../../../lib/personas/preview-data";

export const metadata: Metadata = {
  title: "SmartNFC Studio · Diseña tu soporte de acrílico",
  description: "Personaliza tu soporte SmartNFC Local con QR y NFC: reseñas, carta digital, redes, club de clientes, promociones y contacto.",
  alternates: { canonical: "/studio/local" },
  robots: { index: false, follow: true },
};

export default function StudioLocalPage() {
  if (!cartEnabled()) notFound();
  const p = (id: "LOCAL_MINI" | "LOCAL_STANDARD" | "LOCAL_XL") => formatCLP(priceOf(id, "one_time")!);
  return (
    <SiteShell current="locales">
      <StudioLocal demoUrl={demoQrUrl()} prices={{ LOCAL_MINI: p("LOCAL_MINI"), LOCAL_STANDARD: p("LOCAL_STANDARD"), LOCAL_XL: p("LOCAL_XL"), pack3: formatCLP(PACK_3_MINI_CLP), pack5: formatCLP(PACK_5_MINI_CLP) }} />
    </SiteShell>
  );
}
