// Portada comercial con cinco líneas (mockup aprobado). Componente de servidor, sin estado.
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, ChevronRight, Cog, FireExtinguisher, Headset, Layers3, MapPinned, Nfc, Settings2, ShieldCheck, Sun, TrendingUp, Zap, type LucideIcon } from "lucide-react";
import { CtaBand, CtaButton, Hero, Section, SectionHeading, SiteShell } from "../site";
import { LINE_ICONS } from "../site/SiteHeader";
import { HOME_FAQ } from "../../content/home";
import { HOME_DEMO_WA, HOME_HOW, HOME_LINES, HOME_PRODUCTS, HOME_WHY } from "../../content/home-lines";
import { HOME_ASSETS, SOLUCIONES_ASSETS } from "../../content/soluciones/assets";
import { quoteHref, type SolutionId } from "../../content/soluciones/quote";
import { SITE_LINES } from "../../content/site";
import { getCatalogEntry } from "../../lib/commercial/catalog";
import { CARD_VOLUME_TIERS, TAX_NOTE, formatCLP } from "../../lib/commercial/public-offers";
import styles from "./home-lines.module.css";

/** Precio destacado de cada producto, leído del catálogo (tarifario:2026-12-02). Sin montos escritos a mano. */
function productPrice(id: (typeof HOME_PRODUCTS)[number]["id"]) {
  const amount = (e: ReturnType<typeof getCatalogEntry>) => { const p = e.prices[0]; return p.kind === "amount" ? p.amountClp : null; };
  if (id === "card") {
    const base = amount(getCatalogEntry("CARD"));
    const low = Math.min(...CARD_VOLUME_TIERS.map(t => t.unitClp));
    return base === null ? null : { main: formatCLP(base), note: `c/u · desde ${formatCLP(low)} por volumen · ${TAX_NOTE}` };
  }
  const from = amount(getCatalogEntry("PET_TAG"));
  return from === null ? null : { main: `Desde ${formatCLP(from)}`, note: `${TAX_NOTE} · sin mensualidad obligatoria` };
}

const SOL_MINI: readonly { id: SolutionId; title: string; icon: LucideIcon; asset: keyof typeof SOLUCIONES_ASSETS }[] = [
  { id: "uv", title: "Radiación UV", icon: Sun, asset: "uv" },
  { id: "extintores", title: "Extintores", icon: FireExtinguisher, asset: "extintores" },
  { id: "turismo", title: "Turismo Inteligente", icon: MapPinned, asset: "turismo" },
  { id: "seguridad", title: "Seguridad Ciudadana", icon: ShieldCheck, asset: "seguridad" },
];
const HOW_ICONS = [Layers3, Settings2, Nfc] as const;
const WHY_ICONS = [Zap, Cog, TrendingUp, Headset] as const;

export default function HomeLines() {
  const live = new Map(SITE_LINES.map(l => [l.id, l.live]));
  const solLive = live.get("soluciones") !== false;
  return (
    <SiteShell>
      <Hero id="home-title" title={<>Conectamos el mundo físico con el <span>digital.</span></>}
        lead="Tecnología NFC para conectar personas, mascotas, negocios y organizaciones con nuevas experiencias digitales."
        actions={<><CtaButton href="#lineas" variant="accent">Explorar soluciones <ArrowRight size={18} aria-hidden="true" /></CtaButton>
          {solLive ? <CtaButton href="/soluciones-nfc#cotizador" variant="ghost">Cotizar un proyecto</CtaButton>
            : <CtaButton href={HOME_DEMO_WA} variant="ghost" external>Cotizar un proyecto</CtaButton>}</>}
        badges={[{ icon: ShieldCheck, label: "Más seguridad y control" }, { icon: Layers3, label: "Trazabilidad" }, { icon: Settings2, label: "Información siempre disponible" }, { icon: Cog, label: "Operación eficiente" }]}
        image={HOME_ASSETS.hero} />

      <Section id="lineas" labelledBy="lineas-t" tone="white">
        <SectionHeading id="lineas-t" align="center" eyebrow="Explora nuestras líneas" title="Una tecnología, cinco formas de conectar."
          lead="Soluciones NFC para personas, mascotas, negocios, empresas y organizaciones." />
        <ul className={styles.lines}>
          {HOME_LINES.map(l => {
            const a = HOME_ASSETS[l.asset]; const Icon = LINE_ICONS[l.id]; const on = live.get(l.id) !== false;
            return (
              <li key={l.id} className={styles.line}>
                <div className={styles.media}>
                  <Image src={a.file} alt={a.alt} width={a.width} height={a.height} sizes="(max-width: 719px) 100vw, (max-width: 1099px) 33vw, 270px" loading="lazy" />
                  {l.illustrative ? <span className={styles.tag}>Imagen ilustrativa</span> : null}
                  <span className={styles.icon} aria-hidden="true"><Icon size={20} /></span>
                </div>
                <div className={styles.body}>
                  <h3>{l.title}</h3>
                  <p className={styles.tagline}>{l.tagline}</p>
                  <ul className={styles.bullets}>{l.bullets.map(b => <li key={b}><Check aria-hidden="true" size={15} />{b}</li>)}</ul>
                  {on ? <CtaButton href={l.href} variant={l.id === "personas" || l.id === "mascotas" ? "accent" : "ghost"}>{l.cta}</CtaButton>
                    : <span className={styles.soon}>Próximamente</span>}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section labelledBy="prod-t" tone="gradient">
        <SectionHeading id="prod-t" eyebrow="Productos destacados" title="Lleva SmartNFC contigo." lead="Te asesoramos para elegir y te acompañamos en la compra." />
        <div className={styles.products}>
          {HOME_PRODUCTS.map(p => {
            const on = p.id !== "tag" || live.get("mascotas") !== false;
            return (
              <article key={p.id} className={styles.product}>
                <div className={styles.productMedia}><Image src={p.image.file} alt={p.image.alt} width={p.image.width} height={p.image.height} sizes="(max-width: 899px) 100vw, 300px" loading="lazy" /></div>
                <div className={styles.productBody}>
                  <h3>{p.title}</h3>
                  <p className={styles.tagline}>{p.tagline}</p>
                  {(() => { const pr = productPrice(p.id); return pr ? <p className={styles.productPrice}><b>{pr.main}</b> <span>{pr.note}</span></p> : null; })()}
                  <ul className={styles.bullets}>{p.benefits.map(b => <li key={b}><Check aria-hidden="true" size={15} />{b}</li>)}</ul>
                  <div className={styles.productActions}>
                    {on ? <CtaButton href={p.primary.href} variant="primary">{p.primary.label}</CtaButton> : null}
                    <CtaButton href={p.secondary.href} variant="ghost" external>{p.secondary.label}</CtaButton>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      </Section>

      <Section labelledBy="sol-t" tone="white" tight>
        <div className={styles.solHead}>
          <SectionHeading id="sol-t" eyebrow="Soluciones NFC" title="Tecnología aplicada a terreno." lead="Para empresas, industrias, turismo y municipalidades." />
          {solLive ? <CtaButton href="/soluciones-nfc" variant="ghost">Ver todas las soluciones <ChevronRight size={18} aria-hidden="true" /></CtaButton> : null}
        </div>
        <ul className={styles.sol}>
          {SOL_MINI.map(s => {
            const a = SOLUCIONES_ASSETS[s.asset]; const Icon = s.icon;
            const inner = <>
              <Image src={a.file} alt="" width={a.width} height={a.height} sizes="(max-width: 719px) 100vw, (max-width: 1099px) 50vw, 340px" loading="lazy" />
              <span className={styles.solLabel}><span className={styles.solIcon} aria-hidden="true"><Icon size={18} /></span><b>{s.title}</b>{solLive ? <span className={styles.solCta}>Cotizar <ChevronRight size={16} aria-hidden="true" /></span> : null}</span>
            </>;
            return <li key={s.id}>{solLive
              ? <Link href={quoteHref(s.id, "/soluciones-nfc")} className={styles.solItem} aria-label={`${s.title}: ver información y cotizar`}>{inner}</Link>
              : <div className={styles.solItem}>{inner}</div>}</li>;
          })}
        </ul>
      </Section>

      <Section labelledBy="como-t" tone="soft">
        <SectionHeading id="como-t" align="center" eyebrow="Cómo funciona" title="Un toque, una conexión." />
        <ol className={styles.how}>
          {HOME_HOW.map((s, i) => { const I = HOW_ICONS[i]; return (
            <li key={s.t}><span className={styles.howIcon} aria-hidden="true"><I size={24} /></span><span className={styles.howNum}>Paso {i + 1}</span><b>{s.t}</b><span>{s.d}</span></li>); })}
        </ol>
      </Section>

      <Section labelledBy="why-t" tone="white" tight>
        <div className={styles.whyRow}>
          <h2 id="why-t" className={styles.whyTitle}>¿Por qué SmartNFC?</h2>
          <ul className={styles.why}>{HOME_WHY.map((b, i) => { const I = WHY_ICONS[i]; return <li key={b.t}><I aria-hidden="true" size={26} strokeWidth={1.7} /><span><b>{b.t}</b>{b.d}</span></li>; })}</ul>
        </div>
      </Section>

      <Section labelledBy="faq-t" tone="soft">
        <SectionHeading id="faq-t" align="center" eyebrow="Preguntas frecuentes" title="Resolvemos tus dudas." />
        <div className={styles.faq}>{HOME_FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </Section>

      <CtaBand id="home-cta" title={<>Digitaliza tu operación con <span>SmartNFC.</span></>} image={SOLUCIONES_ASSETS.cierre}
        text="Lleva la tecnología NFC a tu equipo, negocio o territorio con una demostración personalizada.">
        <CtaButton href={HOME_DEMO_WA} variant="accent" external>Solicitar una demostración</CtaButton>
        <CtaButton href={HOME_DEMO_WA} variant="ghost" external>Hablar por WhatsApp</CtaButton>
      </CtaBand>
    </SiteShell>
  );
}
