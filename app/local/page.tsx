// SmartNFC Locales (C1.2): misma estructura visual que Mascotas (portada fotográfica, secciones de ancho completo y cierre).
// Precios y condiciones salen de lib/commercial/public-offers.ts. Sin Club (D9), sin captura de datos (D6) y sin
// contratación inmediata (D16): Local Pro sigue sujeto a disponibilidad comercial. El asistente (F3) vive en LocalesFlow.
import type { Metadata } from "next";
import Image from "next/image";
import { BarChart3, CalendarRange, Check, Megaphone, MessageCircle, MousePointerClick, Palette, PencilLine, RefreshCw, Share2, Star, Store, UtensilsCrossed, type LucideIcon } from "lucide-react";
import { CtaBand, CtaButton, Hero, Section, SectionHeading, SiteShell } from "../../components/site";
import LocalesFlow from "../../components/locales/LocalesFlow";
import { PhoneFrame } from "../../components/locales/LocalesPreview";
import { buildProposal } from "../../lib/locales/proposal";
import { PACK_3_MINI_CLP, PACK_5_MINI_CLP, TAX_NOTE, formatCLP, getPublicOffer, priceOf } from "../../lib/commercial/public-offers";
import { MAX_POINT_ACTIONS } from "../../lib/local/public-actions";
import { cartEnabled } from "../../lib/cart/rules";
import { SALES_WHATSAPP_DIGITS } from "../../content/locales/contact";
import { LOCALES_LANDING_ASSETS as L, SUPPORT_ASSETS } from "../../content/locales/assets";
import JsonLd from "../../components/seo/JsonLd";
import { faqSchema, graph, organizationSchema, serviceSchema } from "../../lib/seo/structured-data";
import styles from "./local.module.css";

const title = "SmartNFC Locales | Puntos NFC y QR para tu negocio";
const description = "Puntos NFC y QR con la marca de tu local: reseñas en Google, WhatsApp, redes, carta, promociones y ubicación en un solo toque. Arma tu propuesta en minutos.";

export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: "/local" },
  openGraph: { title, description, url: "/local", type: "website", locale: "es_CL", siteName: "SmartNFC",
    images: [{ url: "/images/locales/local-og.jpg", width: 1200, height: 630, alt: "Comedor de un restaurante de ejemplo con puntos SmartNFC Locales" }] },
};

const wa = (t: string) => `https://wa.me/${SALES_WHATSAPP_DIGITS}?text=${encodeURIComponent(t)}`;
const WA_QUOTE = wa("Hola, quiero cotizar SmartNFC Locales para mi negocio.");
const WA_DEMO = wa("Hola, quiero ver una demostración de SmartNFC Locales.");
const ILLUSTRATIVE = "Imagen ilustrativa";

const STEPS = [
  { t: "Personalizamos tu punto NFC", d: "Tu logo y tus colores en un soporte de acrílico. Vinculamos el NFC y el QR antes de entregarlo." },
  { t: "Lo instalas en tu negocio", d: "En el mesón, las mesas o la entrada: donde tus clientes esperan, pagan o se sientan." },
  { t: "Tus clientes interactúan con un toque", d: "Acercan el teléfono o escanean el QR y se abre tu página, sin instalar aplicaciones." },
] as const;

const USES: readonly { icon: LucideIcon; t: string; d: string }[] = [
  { icon: UtensilsCrossed, t: "Carta digital", d: "Tu carta o catálogo publicado, siempre a mano." },
  { icon: Star, t: "Reseñas de Google", d: "Un toque para dejar su opinión." },
  { icon: MessageCircle, t: "WhatsApp", d: "Reservas y consultas directas." },
  { icon: Share2, t: "Redes sociales", d: "Instagram, TikTok, Facebook y más." },
  { icon: Megaphone, t: "Promociones", d: "Ofertas con fecha de inicio y término." },
  { icon: Store, t: "Información comercial", d: "Ubicación, horario y teléfono." },
];

/** Funciones existentes de Local Pro: la plataforma, no solo el acrílico. */
const PLATFORM: readonly { icon: LucideIcon; t: string; d: string }[] = [
  { icon: PencilLine, t: "Acciones editables", d: `Hasta ${MAX_POINT_ACTIONS} acciones por punto, en el orden que quieras.` },
  { icon: BarChart3, t: "Visitas y clics", d: "Cuántos abren tu página y qué eligen, por punto y por acción." },
  { icon: CalendarRange, t: "Promociones con vigencia", d: "Programa ofertas con fecha de inicio y de término." },
  { icon: Palette, t: "Tu marca", d: "Logo, portada y colores de tu local en cada página." },
  { icon: RefreshCw, t: "Sin reimprimir", d: "Cambias el contenido y el soporte sigue siendo el mismo." },
  { icon: MousePointerClick, t: "Por período", d: "Hoy, esta semana, este mes o el rango que elijas." },
];

const FAQ = [
  ["¿Mis clientes necesitan una aplicación?", "No. La página se abre en el navegador del teléfono: por NFC en equipos compatibles y por código QR en el resto."],
  ["¿Puedo cambiar lo que abre el punto?", "Sí. Cambias las acciones desde tu panel y el soporte sigue siendo el mismo."],
  ["¿SmartNFC aloja mi carta o catálogo?", "No. El punto enlaza la carta o el catálogo que ya tengas publicado en internet: tu sitio web, un PDF en línea o una plataforma."],
  ["¿Qué pasa si pauso Local Pro?", "Tus locales, puntos y códigos se conservan. Mientras tanto, el punto muestra un aviso de «temporalmente inactivo» y, al reactivar, vuelve a abrir el mismo contenido."],
  ["¿Garantizan reseñas o seguidores?", "No. Medimos visitas y clics. No confirmamos reseñas publicadas, seguidores ni compras."],
] as const;

/** "A", "NFC", "QR", "B" → "a, NFC, QR y b" (las siglas conservan mayúsculas). */
function listText(items: readonly string[]) {
  const words = items.map(i => (/^[A-Z]{2,}$/.test(i) ? i : i[0].toLowerCase() + i.slice(1)));
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} y ${words[words.length - 1]}` : words.join("");
}

export default function LocalPage() {
  const localPro = getPublicOffer("LOCAL_PRO");
  const monthly = priceOf("LOCAL_PRO", "monthly")!;
  const annual = priceOf("LOCAL_PRO", "annual");
  const supports = (["LOCAL_MINI", "LOCAL_STANDARD", "LOCAL_XL"] as const).map(id => ({ id, offer: getPublicOffer(id), price: priceOf(id, "one_time")! }));
  const includes = supports[0].offer.physical?.includes ?? [];
  // Ejemplos de inicio con el primer mes de licencia, calculados desde el catálogo vigente.
  const starters = [
    { t: "1 Mini + Local Pro", soporte: priceOf("LOCAL_MINI", "one_time")! },
    { t: "Pack 3 Mini + Local Pro", soporte: PACK_3_MINI_CLP },
    { t: "Pack 5 Mini + Local Pro", soporte: PACK_5_MINI_CLP },
  ].map(s => ({ ...s, total: s.soporte + monthly }));
  const proOpen = localPro.availability === "available";
  const sample = buildProposal({});

  return (
    <SiteShell current="locales">
      <JsonLd data={graph(organizationSchema(), serviceSchema({ path: "/local", name: "SmartNFC Locales", description, serviceType: "Puntos NFC y QR para negocios",
        offers: [
          { name: "Soporte Mini", price: priceOf("LOCAL_MINI", "one_time")! },
          { name: "Soporte Standard", price: priceOf("LOCAL_STANDARD", "one_time")! },
          { name: "Soporte XL", price: priceOf("LOCAL_XL", "one_time")! },
          { name: "Local Pro", price: priceOf("LOCAL_PRO", "monthly")!, unit: "mes" },
        ] }), faqSchema(FAQ))} />

      <Hero id="local-title" eyebrow="SmartNFC Locales" title={<>Convierte cada visita en una <span>oportunidad.</span></>}
        lead="Conecta a tus clientes con tu carta, promociones, redes sociales y reseñas de Google. Todo con un solo toque."
        actions={<><CtaButton href="#configurador" variant="accent"><Store size={18} aria-hidden="true" />Arma tu propuesta</CtaButton><CtaButton href="#precios" variant="ghost">Ver precios</CtaButton></>}
        badges={[{ icon: UtensilsCrossed, label: "Carta y promociones" }, { icon: Star, label: "Reseñas de Google" }, { icon: BarChart3, label: "Visitas y clics" }]}
        image={L.portada} imageNote={ILLUSTRATIVE} />

      <Section className={styles.compact} id="como" labelledBy="l-como" tone="white">
        <SectionHeading id="l-como" align="center" eyebrow="Cómo funciona" title="Tu punto inteligente en tres pasos." />
        <ol className={styles.stepsV}>
          <li className={styles.stepV}>
            <div className={`${styles.stepMedia} ${styles.stepProduct}`}><Image src={SUPPORT_ASSETS.LOCAL_STANDARD!.src} alt="Soporte de acrílico SmartNFC personalizado" width={SUPPORT_ASSETS.LOCAL_STANDARD!.width} height={SUPPORT_ASSETS.LOCAL_STANDARD!.height} sizes="(max-width: 899px) 60vw, 220px" loading="lazy" /></div>
            <div><h3><span aria-hidden="true">1</span>{STEPS[0].t}</h3><p>{STEPS[0].d}</p></div>
          </li>
          <li className={styles.stepV}>
            <div className={styles.stepMedia}><Image src={L.local.file} alt={L.local.alt} width={L.local.width} height={L.local.height} sizes="(max-width: 899px) 100vw, 380px" loading="lazy" /><span className={styles.photoNote}>{ILLUSTRATIVE}</span></div>
            <div><h3><span aria-hidden="true">2</span>{STEPS[1].t}</h3><p>{STEPS[1].d}</p></div>
          </li>
          <li className={styles.stepV}>
            <div className={`${styles.stepMedia} ${styles.stepPhone}`}><PhoneFrame proposal={sample} compact /></div>
            <div><h3><span aria-hidden="true">3</span>{STEPS[2].t}</h3><p>{STEPS[2].d}</p></div>
          </li>
        </ol>
      </Section>

      <Section className={styles.compact} id="aplicaciones" labelledBy="l-apps" tone="soft">
        <div className={styles.apps}>
          <div className={styles.appsMedia}><Image src={L.aplicacion.file} alt={L.aplicacion.alt} width={L.aplicacion.width} height={L.aplicacion.height} sizes="(max-width: 899px) 100vw, 640px" loading="lazy" /><span className={styles.photoNote}>{ILLUSTRATIVE}</span></div>
          <div>
            <SectionHeading id="l-apps" eyebrow="Aplicaciones comerciales" title="Todo lo que tu cliente busca, a un toque." lead="Eliges qué abre cada punto y lo cambias cuando quieras." />
            <ul className={styles.uses}>{USES.map(({ icon: I, t, d }) => <li key={t}><span className={styles.useIcon} aria-hidden="true"><I size={20} /></span><span><b>{t}</b>{d}</span></li>)}</ul>
          </div>
        </div>
      </Section>

      <Section className={styles.compact} id="configurador" labelledBy="l-demo" tone="gradient">
        <SectionHeading id="l-demo" align="center" eyebrow="Demostración interactiva" title="Arma tu propuesta y mira cómo se vería."
          lead="Responde unas preguntas y la vista previa se actualiza con tu rubro y tus acciones. No pedimos tus datos y nada se guarda mientras respondes." />
        <div className={`fl-page ${styles.demoBox}`}><LocalesFlow exitHref="#precios" /></div>
      </Section>

      <Section className={styles.compact} id="soportes" labelledBy="l-sop" tone="white">
        <div className={styles.supportsHero}>
          <div className={styles.supportsHeroMedia}><Image src={L.soportes.file} alt={L.soportes.alt} width={L.soportes.width} height={L.soportes.height} sizes="(max-width: 899px) 100vw, 700px" loading="lazy" /><span className={styles.photoNote}>{ILLUSTRATIVE}</span></div>
          <div>
            <SectionHeading id="l-sop" eyebrow="Soportes · pago único" title="Tres formatos para cada rincón de tu local." lead={`Acrílico personalizado con tu marca. Incluye ${listText(includes)}.`} />
            <ul className={styles.supportCards}>
              {supports.map(s => { const a = SUPPORT_ASSETS[s.id]; return (
                <li key={s.id} className={styles.supportCard}>
                  <div className={styles.supportMedia}>{a ? <Image src={a.src} alt={`${s.offer.name} de acrílico`} width={a.width} height={a.height} sizes="120px" loading="lazy" /> : null}</div>
                  <h3>{s.offer.name.replace("Soporte ", "")}</h3>
                  <p className={styles.supportSize}>{s.offer.physical?.size}</p>
                  <p className={styles.supportPrice}>{formatCLP(s.price)}</p>
                </li>); })}
            </ul>
            <p className={styles.small}>{TAX_NOTE}. Requieren una licencia {localPro.name} activa. Instalación y despacho no incluidos.</p>
          </div>
        </div>
      </Section>

      <section className={styles.platform} aria-labelledby="l-plat">
        <div className={styles.wrapWide}>
          <p className={styles.platformEyebrow}>Plataforma {localPro.name}</p>
          <h2 id="l-plat" className={styles.platformTitle}>No es solo un acrílico. Es tu plataforma para atraer y medir.</h2>
          <ul className={styles.platformGrid}>{PLATFORM.map(({ icon: I, t, d }) => <li key={t}><I size={26} aria-hidden="true" /><h3>{t}</h3><p>{d}</p></li>)}</ul>
        </div>
      </section>

      <Section className={styles.compact} id="precios" labelledBy="l-pre" tone="soft">
        <SectionHeading id="l-pre" align="center" eyebrow="Precios" title="Precios claros, sin sorpresas." lead={`Valores en pesos chilenos, ${TAX_NOTE}. La licencia y los soportes se contratan por separado.`} />
        <div className={styles.priceGrid}>
          <article className={`${styles.card} ${styles.cardDark}`} aria-labelledby="price-local-pro">
            <p className={styles.cardKicker}>Licencia mensual o anual</p>
            <h3 id="price-local-pro">{localPro.name}</h3>
            <p className={styles.price}>{formatCLP(monthly)}<span>/mes</span></p>
            {annual !== null && <p className={styles.altPrice}>Plan anual: <b>{formatCLP(annual)}</b>/año, {TAX_NOTE}. Se coordina con nuestro equipo comercial.</p>}
            <ul className={styles.checks}>
              <li><Check size={16} aria-hidden="true" />{localPro.limits?.locations} local y hasta {localPro.limits?.pointsPerLocation} puntos activos</li>
              <li><Check size={16} aria-hidden="true" />El cobro comienza desde la entrega operativa</li>
              <li><Check size={16} aria-hidden="true" />Más de {localPro.limits?.pointsPerLocation} puntos o varios locales: cotización</li>
            </ul>
          </article>
          <article className={`${styles.card} ${styles.cardStarter}`} aria-labelledby="price-starters">
            <p className={styles.cardKicker}>Ejemplos referenciales para empezar</p>
            <h3 id="price-starters">Soportes + primer mes de {localPro.name}</h3>
            <ul className={styles.rows}>{starters.map(s => <li key={s.t}><span>{s.t}</span><b>{formatCLP(s.total)}</b></li>)}</ul>
            <p className={styles.small}>Incluye el primer mes de licencia. Luego {formatCLP(monthly)} mensuales. {TAX_NOTE}. Despacho e instalación no incluidos.</p>
            {!proOpen && <p className={styles.small}><b>Valores referenciales sujetos a disponibilidad comercial.</b> Consulta por WhatsApp antes de contratar.</p>}
          </article>
          <article className={styles.card} aria-labelledby="price-packs">
            <p className={styles.cardKicker}>Soportes y packs · pago único</p>
            <h3 id="price-packs">Acrílico personalizado</h3>
            <ul className={styles.rows}>
              {supports.map(s => <li key={s.id}><span>{s.offer.name} <small>{s.offer.physical?.size}</small></span><b>{formatCLP(s.price)}</b></li>)}
              <li><span>Pack 3 Mini</span><b>{formatCLP(PACK_3_MINI_CLP)}</b></li>
              <li><span>Pack 5 Mini</span><b>{formatCLP(PACK_5_MINI_CLP)}</b></li>
            </ul>
            <p className={styles.small}>Los packs son solo soportes: no incluyen meses de licencia.</p>
            {cartEnabled() && <CtaButton href="/studio/local" variant="ghost"><Palette size={18} aria-hidden="true" />Diseña tu acrílico en Studio</CtaButton>}
          </article>
        </div>
        <ul className={styles.terms}>
          <li>Los soportes requieren una licencia {localPro.name} activa para funcionar.</li>
          <li>La instalación se cotiza aparte. El despacho se cobra según destino.</li>
          <li>La contratación se coordina directamente con nuestro equipo después de revisar tu propuesta.</li>
        </ul>
      </Section>

      <Section className={styles.compact} id="preguntas" labelledBy="l-faq" tone="white">
        <SectionHeading id="l-faq" align="center" eyebrow="Preguntas frecuentes" title="Lo que más nos preguntan." />
        <div className={styles.faq}>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </Section>

      <CtaBand id="l-cta" image={{ file: L.local.file, alt: "" }} title={<>Tu local, conectado con <span>cada cliente.</span></>}
        text="Te ayudamos a elegir los puntos y las acciones que más le sirven a tu negocio.">
        <CtaButton href={WA_QUOTE} variant="accent" external>Cotizar por WhatsApp</CtaButton>
        <CtaButton href={WA_DEMO} variant="ghost" external>Solicitar demostración</CtaButton>
      </CtaBand>
    </SiteShell>
  );
}
