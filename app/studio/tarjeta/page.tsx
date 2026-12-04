// C2a · SmartNFC Studio público (/studio/tarjeta): diseño de tarjeta sin cuenta, guardado en el carrito del navegador.
// Sin sesión, empresa ni base de datos; sin carga de imágenes; precios y reglas los sigue calculando el servidor.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import SiteShell from "../../../components/site/SiteShell";
import StudioCard from "../../../components/studio/StudioCard";
import { cartEnabled } from "../../../lib/cart/rules";
import { CARD_VOLUME_TIERS, formatCLP } from "../../../lib/commercial/public-offers";
import { demoQrUrl } from "../../../lib/personas/preview-data";

export const metadata: Metadata = {
  title: "SmartNFC Studio · Diseña tu tarjeta NFC",
  description: "Elige plantilla, color y textos de tu tarjeta NFC SmartNFC y agrégala a tu cotización.",
  alternates: { canonical: "/studio/tarjeta" },
  robots: { index: false, follow: true },
};

export default function StudioTarjetaPage() {
  if (!cartEnabled()) notFound();
  const tiers = CARD_VOLUME_TIERS.slice(0, 3).map(t => ({ label: t.max ? `${t.min}–${t.max} u.` : `${t.min}+ u.`, price: formatCLP(t.unitClp) }));
  return (
    <SiteShell current="personas">
      <StudioCard demoUrl={demoQrUrl()} tiers={tiers} />
    </SiteShell>
  );
}
