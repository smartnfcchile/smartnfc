import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Building2, Cpu, PawPrint, Store, UserRound } from "lucide-react";
import { CardGrid, CommercialCard, CtaBand, CtaButton, Section, SectionHeading, SiteShell } from "../../../components/site";
import { SITE_ACCESS, SITE_LINES } from "../../../content/site";

// Página interna para revisar visualmente la estructura comercial compartida (Etapa 1). En producción no existe
// (404) salvo FLOW_DEMO_ENABLED=1, igual que /dev/flujo-demo. Nunca se indexa. Sin precios ni datos reales.
export const metadata: Metadata = { title: "Revisión estructura comercial", robots: { index: false, follow: false } };

const ICONS = { personas: UserRound, mascotas: PawPrint, locales: Store, empresas: Building2, soluciones: Cpu } as const;

export default function EstructuraComercialPage() {
  if (process.env.NODE_ENV === "production" && process.env.FLOW_DEMO_ENABLED !== "1") notFound();
  return (
    <SiteShell current="personas">
      <Section labelledBy="rev-lineas">
        <SectionHeading id="rev-lineas" eyebrow="Revisión interna" title="Cinco líneas comerciales"
          lead="Mascotas y Soluciones NFC aparecen como «Próximamente» hasta que existan sus rutas." />
        <CardGrid>
          {SITE_LINES.map(l => {
            const Icon = ICONS[l.id];
            return <CommercialCard key={l.id} title={l.label} icon={<Icon size={22} />} unavailable={!l.live} cta={{ label: `Ver ${l.label}`, href: l.href }}>
              <p>{l.short}</p>
            </CommercialCard>;
          })}
        </CardGrid>
      </Section>
      <Section>
        <SectionHeading align="center" title="Botones" />
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center", marginTop: 16 }}>
          <CtaButton href="/personas">Primario</CtaButton>
          <CtaButton href="/local" variant="accent">Acción</CtaButton>
          <CtaButton href="/empresas" variant="ghost">Secundario</CtaButton>
        </div>
      </Section>
      <CtaBand id="rev-cta" title="Conectamos el mundo físico con el digital." text="Banda de cierre reutilizable.">
        <CtaButton href={SITE_ACCESS.whatsapp.href} variant="accent" external>{SITE_ACCESS.whatsapp.label}</CtaButton>
        <CtaButton href="/personas" variant="ghost">Ver Personas</CtaButton>
      </CtaBand>
    </SiteShell>
  );
}
