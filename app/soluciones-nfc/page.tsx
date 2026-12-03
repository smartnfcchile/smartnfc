import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Building, ChevronRight, ClipboardCheck, Cog, Factory, FireExtinguisher, Fish, HardHat, Landmark, Layers3, MapPinned, Mountain, Nfc, ScanLine, Settings2, ShieldCheck, Sun, TrendingUp, Zap, type LucideIcon } from "lucide-react";
import { CtaBand, CtaButton, Hero, Section, SectionHeading, SiteShell } from "../../components/site";
import CampaignLandingContent from "../../components/soluciones/CampaignLandingContent";
import SolucionesQuote from "../../components/soluciones/SolucionesQuote";
import styles from "../../components/soluciones/soluciones.module.css";
import { SOLUCIONES_ASSETS as A } from "../../content/soluciones/assets";
import { SOLUCIONES_BENEFITS, SOLUCIONES_CARDS, SOLUCIONES_SECTORS, SOLUCIONES_STEPS, STATUS_LABEL, WA_DEMO } from "../../content/soluciones/landing";
import { quoteHref } from "../../content/soluciones/quote";
import { uvDemo, uvImage } from "../../lib/soluciones/uv-demo";

// Landing Soluciones NFC. En producción responde 404 hasta definir SOLUCIONES_LANDING_ENABLED=1; no se indexa.
// Escenas ilustrativas. Sin precios (cotización por solicitud), sin casos de éxito, sin promesas de asistencia de emergencia.
export const metadata: Metadata = {
  title: "Soluciones NFC | Conectamos el mundo físico con el digital",
  description: "Puntos NFC y QR para industria, prevención de riesgos, turismo y espacios públicos. Solicita una demostración o una propuesta.",
  alternates: { canonical: "/soluciones-nfc" },
  robots: { index: false, follow: false },
};

const CARD_ICONS: Record<(typeof SOLUCIONES_CARDS)[number]["id"], LucideIcon> = { uv: Sun, extintores: FireExtinguisher, turismo: MapPinned, seguridad: ShieldCheck };
const STEP_ICONS = [ClipboardCheck, Nfc, ScanLine] as const;
const BENEFIT_ICONS = [Zap, Cog, TrendingUp, Layers3] as const;
const SECTOR_ICONS = [Factory, HardHat, Landmark, Mountain, Fish] as const;

export default function SolucionesNfcPage() {
  if (process.env.VERCEL_ENV === "production" && process.env.SOLUCIONES_LANDING_ENABLED !== "1") notFound();
  const demoRoutes = process.env.VERCEL_ENV !== "production"; // /demo/uv-2 solo existe fuera de producción
  return (
    <SiteShell current="soluciones">
      <Hero id="s-h1" eyebrow="Soluciones NFC" title={<>Conectamos el mundo físico con el <span>digital.</span></>}
        lead="Transformamos equipos, espacios y servicios en puntos inteligentes de información, seguridad y gestión."
        actions={<><CtaButton href="#cotizador" variant="accent">Cotizar mi proyecto</CtaButton><CtaButton href={WA_DEMO} variant="ghost" external>Solicitar demostración</CtaButton></>}
        badges={[{ icon: ShieldCheck, label: "Más seguridad y prevención" }, { icon: Layers3, label: "Trazabilidad" }, { icon: Settings2, label: "Información actualizable" }, { icon: Cog, label: "Operación eficiente" }]}
        image={A.hero} />

      <Section id="soluciones" labelledBy="s-sol" tone="white">
        <SectionHeading id="s-sol" align="center" eyebrow="Nuestras soluciones" title="Tecnología NFC para empresas, industrias y municipalidades."
          lead="Cada solución se adapta a tu operación. Imágenes ilustrativas." />
        <ul className={styles.cards}>
          {SOLUCIONES_CARDS.map(c => { const a = A[c.asset]; const I = CARD_ICONS[c.id]; return (
            <li key={c.id} className={styles.card}>
              <div className={styles.cardMedia}>
                <Image src={a.file} alt={a.alt} width={a.width} height={a.height} sizes="(max-width: 719px) 100vw, (max-width: 1099px) 50vw, 340px" loading="lazy" />
                <span className={styles.cardIcon} aria-hidden="true"><I size={22} /></span>
              </div>
              <div className={styles.cardBody}>
                <span className={styles.badge} data-s={c.status}>{STATUS_LABEL[c.status]}</span>
                <h3>{c.title}</h3><p>{c.text}</p>
                <a className={styles.cardCta} href={quoteHref(c.id)}>{c.cta}<ChevronRight size={16} aria-hidden="true" /></a>
              </div>
            </li>); })}
        </ul>
      </Section>

      <Section labelledBy="s-como" tone="soft" tight>
        <SectionHeading id="s-como" align="center" eyebrow="Cómo funciona" title="De la necesidad al punto inteligente." />
        <ol className={styles.flow}>
          {SOLUCIONES_STEPS.map((s, i) => { const I = STEP_ICONS[i]; return (
            <li key={s.t}><span className={styles.flowIcon} aria-hidden="true"><I size={26} /></span><small>Paso {i + 1}</small><b>{s.t}</b><span>{s.d}</span></li>); })}
        </ol>
      </Section>

      <Section id="cotizador" labelledBy="s-cot" tone="gradient">
        <div className={styles.quoteHead}>
          <SectionHeading id="s-cot" eyebrow="Cotizador inteligente" title="¿Qué solución necesita tu organización?"
            lead="Elige una solución y responde unas preguntas pensadas para ese tipo de proyecto. Te enviamos una propuesta a la medida." />
        </div>
        <SolucionesQuote />
      </Section>

      <Section labelledBy="s-acc" tone="white">
        <div className={styles.action}>
          <div className={styles.actionText}>
            <SectionHeading id="s-acc" eyebrow="Tecnología en acción" title="Así se ve un punto de Prevención UV."
              lead="Esta es la página de demostración de la campaña UV de SmartNFC, con el mismo componente que se abre al acercar el celular a un punto en faena." />
            <ul className={styles.actionList}>
              <li><Sun size={20} aria-hidden="true" />Escala de radiación UV y recomendaciones de protección.</li>
              <li><Building size={20} aria-hidden="true" />Contenido administrado por la organización.</li>
            </ul>
            {demoRoutes ? <CtaButton href="/demo/uv-2" variant="ghost">Abrir demostración UV completa</CtaButton> : null}
          </div>
          <div className={styles.device}>
            <div className={styles.deviceScreen} tabIndex={0} aria-label="Demostración de la página UV (desplazable)">
              <CampaignLandingContent design={uvDemo.design} blocks={uvDemo.blocks} demoMedia={{ [uvImage]: "/images/campaigns/uv-aquaculture.webp" }} preview={false} />
            </div>
          </div>
        </div>
      </Section>

      <Section labelledBy="s-ben" tone="soft" tight>
        <div className={styles.split}>
          <div>
            <h2 id="s-ben" className={styles.splitTitle}>¿Por qué SmartNFC?</h2>
            <ul className={styles.iconList}>{SOLUCIONES_BENEFITS.map((b, i) => { const I = BENEFIT_ICONS[i]; return <li key={b.t}><I size={26} strokeWidth={1.7} aria-hidden="true" /><span><b>{b.t}</b>{b.d}</span></li>; })}</ul>
          </div>
          <div>
            <h2 className={styles.splitTitle}>Sectores</h2>
            <ul className={styles.sectors}>{SOLUCIONES_SECTORS.map((b, i) => { const I = SECTOR_ICONS[i]; return <li key={b.t}><I size={28} strokeWidth={1.6} aria-hidden="true" /><b>{b.t}</b><span>{b.d}</span></li>; })}</ul>
          </div>
        </div>
      </Section>

      <CtaBand id="s-cta" image={A.cierre} title={<>¿Qué podemos conectar en <span>tu organización?</span></>}
        text="Diseñamos contigo la solución NFC para tu equipo, tus instalaciones o tu territorio.">
        <CtaButton href="#cotizador" variant="accent">Diseñar mi solución NFC</CtaButton>
        <CtaButton href={WA_DEMO} variant="ghost" external>Solicitar una demostración</CtaButton>
      </CtaBand>
      <div className={styles.legal}><p>Las imágenes son escenas ilustrativas y no corresponden a instalaciones de clientes.</p></div>
    </SiteShell>
  );
}
