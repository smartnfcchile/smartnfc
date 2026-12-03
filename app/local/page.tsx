// SmartNFC Locales (F2): capa pública indexable + experiencia conversacional.
// Todos los precios y condiciones salen de lib/commercial/public-offers.ts (F1). Sin Club (D9), sin captura de
// datos (D6) y sin contratación inmediata (D16). El resultado económico y la solicitud final (F3) viven en LocalesFlow.
import type { Metadata } from "next";
import SiteShell from "../../components/site/SiteShell";
import LocalesFlow from "../../components/locales/LocalesFlow";
import SupportToken from "../../components/locales/SupportToken";
import { PACK_3_MINI_CLP, PACK_5_MINI_CLP, TAX_NOTE, formatCLP, getPublicOffer, priceOf } from "../../lib/commercial/public-offers";
import { MAX_POINT_ACTIONS } from "../../lib/local/public-actions";
import JsonLd from "../../components/seo/JsonLd";
import { faqSchema, graph, organizationSchema, serviceSchema } from "../../lib/seo/structured-data";
import Image from "next/image";
import { BarChart3, MousePointerClick, CalendarRange } from "lucide-react";
import { CtaButton, Hero } from "../../components/site";
import { SUPPORT_ASSETS } from "../../content/locales/assets";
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

const FEATURES = [
  { t: "Tu marca en cada punto", d: "Una página con el logo, la portada y los colores de tu local." },
  { t: "Las acciones que tú eliges", d: `WhatsApp, reseñas en Google, redes sociales, carta, promociones, ubicación y teléfono. Hasta ${MAX_POINT_ACTIONS} acciones por punto, en el orden que quieras.` },
  { t: "Promociones con vigencia", d: "Cada promoción puede tener fecha de inicio y de término." },
  { t: "Cambia sin reimprimir", d: "El mismo NFC y QR sirven aunque cambies lo que abre el punto." },
] as const;

/** Métricas existentes del panel Local Pro (visitas y clics por acción, por período). */
const METRICS = [
  { icon: BarChart3, t: "Visitas por punto", d: "Cuántas personas abrieron tu página desde cada mesa, mesón o entrada." },
  { icon: MousePointerClick, t: "Clics por acción", d: "Qué eligen tus clientes: carta, reseñas, Instagram, WhatsApp o promociones." },
  { icon: CalendarRange, t: "Comparación por período", d: "Hoy, esta semana, la semana pasada, este mes o el rango que elijas." },
] as const;

const STEPS = [
  { t: "Armamos tu propuesta", d: "Eliges qué quieres lograr y dónde irán los puntos. Los soportes llevan tu marca con personalización gráfica estándar." },
  { t: "Dejamos cada punto listo", d: "SmartNFC vincula el NFC y el QR de cada soporte antes de entregarlo." },
  { t: "Tus clientes acercan el teléfono", d: "Se abre tu página en el navegador, sin instalar nada. Tú cambias las acciones cuando quieras." },
] as const;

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
  // C1.1 · Ejemplos de inicio con el primer mes de licencia (montos calculados desde el catálogo vigente, sin escribirlos a mano).
  const starters = [
    { t: "1 Mini + Local Pro", soporte: priceOf("LOCAL_MINI", "one_time")! },
    { t: "Pack 3 Mini + Local Pro", soporte: PACK_3_MINI_CLP },
    { t: "Pack 5 Mini + Local Pro", soporte: PACK_5_MINI_CLP },
  ].map(s => ({ ...s, total: s.soporte + monthly }));
  const proOpen = localPro.availability === "available";

  return (
    <SiteShell current="locales">
    <div className={styles.page}>
      <JsonLd data={graph(organizationSchema(), serviceSchema({ path: "/local", name: "SmartNFC Locales", description, serviceType: "Puntos NFC y QR para negocios",
        offers: [
          { name: "Soporte Mini", price: priceOf("LOCAL_MINI", "one_time")! },
          { name: "Soporte Standard", price: priceOf("LOCAL_STANDARD", "one_time")! },
          { name: "Soporte XL", price: priceOf("LOCAL_XL", "one_time")! },
          { name: "Local Pro", price: priceOf("LOCAL_PRO", "monthly")!, unit: "mes" },
        ] }), faqSchema(FAQ))} />

      <div>
        <Hero id="local-title" eyebrow="SmartNFC Locales" title={<>Convierte cada visita en una <span>oportunidad.</span></>}
          lead="Conecta a tus clientes con tu carta, promociones, redes sociales y reseñas de Google. Todo con un solo toque."
          actions={<><CtaButton href="#configurador" variant="accent">Arma tu propuesta</CtaButton><CtaButton href="#soportes" variant="ghost">Ver soportes y precios</CtaButton></>}
          extra="Toma unos minutos. No pedimos tus datos y nada se guarda mientras respondes."
          image={{ file: "/images/locales/escena-sakura-meson.webp", width: 1600, height: 900, alt: "Barra de un restaurante de ejemplo con un punto SmartNFC" }} imageNote="Imagen ilustrativa" />

        <section id="configurador" className={`fl-page ${styles.configurator}`} aria-label="Configurador de propuesta">
          <LocalesFlow exitHref="#precios" />
        </section>

        <section id="soportes" className={`${styles.section} ${styles.wrap}`} aria-labelledby="soportes-title" tabIndex={-1}>
          <p className={styles.eyebrow}>Soportes · pago único</p>
          <h2 id="soportes-title" className={styles.h2}>Elige el soporte para cada lugar de tu local</h2>
          <p className={styles.sectionLead}>Acrílico personalizado con tu marca, NFC y QR. Incluye {listText(includes)}.</p>
          <ul className={styles.supportCards}>
            {supports.map(s => { const a = SUPPORT_ASSETS[s.id]; return (
              <li key={s.id} className={styles.supportCard}>
                <div className={styles.supportMedia}>{a ? <Image src={a.src} alt={`${s.offer.name}, soporte de acrílico de ejemplo`} width={a.width} height={a.height} sizes="(max-width: 719px) 60vw, 240px" loading="lazy" /> : <SupportToken size={s.id} scale={3} />}</div>
                <h3>{s.offer.name.replace("Soporte ", "")}</h3>
                <p className={styles.supportSize}>{s.offer.physical?.size}</p>
                <p className={styles.supportPrice}>{formatCLP(s.price)}<span> {TAX_NOTE}</span></p>
              </li>); })}
          </ul>
          <p className={styles.small}>Los soportes requieren una licencia {localPro.name} activa para funcionar. Instalación y despacho no incluidos.</p>
        </section>

        <section className={`${styles.section} ${styles.wrap}`} aria-labelledby="que-hace">
          <h2 id="que-hace" className={styles.h2}>Qué puede hacer tu punto</h2>
          <ul className={styles.features}>
            {FEATURES.map(f => <li key={f.t}><h3>{f.t}</h3><p>{f.d}</p></li>)}
          </ul>
        </section>

        <section className={styles.metricsBand} aria-labelledby="metricas-title">
          <div className={styles.wrap}>
            <p className={styles.eyebrow}>Métricas incluidas en {localPro.name}</p>
            <h2 id="metricas-title" className={styles.h2}>Mide qué pasa en cada punto</h2>
            <ul className={styles.metrics}>
              {METRICS.map(({ icon: I, t, d }) => <li key={t}><I size={28} aria-hidden="true" /><h3>{t}</h3><p>{d}</p></li>)}
            </ul>
          </div>
        </section>

        <section className={`${styles.section} ${styles.wrap}`} aria-labelledby="como-funciona">
          <h2 id="como-funciona" className={styles.h2}>Cómo funciona</h2>
          <ol className={styles.steps}>
            {STEPS.map(s => <li key={s.t}><h3>{s.t}</h3><p>{s.d}</p></li>)}
          </ol>
        </section>

        <section id="precios" className={`${styles.section} ${styles.wrap}`} aria-labelledby="precios-title" tabIndex={-1}>
          <h2 id="precios-title" className={styles.h2}>Precios y condiciones</h2>
          <p className={styles.sectionLead}>Valores en pesos chilenos, {TAX_NOTE}. La licencia y los soportes se contratan por separado.</p>

          <div className={styles.priceGrid}>
            <article className={`${styles.card} ${styles.cardDark}`} aria-labelledby="price-local-pro">
              <p className={styles.cardKicker}>Licencia mensual o anual</p>
              <h3 id="price-local-pro">{localPro.name}</h3>
              <p className={styles.price}>{formatCLP(monthly)}<span>/mes</span></p>
              {annual !== null && <p className={styles.altPrice}>Plan anual: <b>{formatCLP(annual)}</b>/año, {TAX_NOTE}. Se coordina con nuestro equipo comercial.</p>}
              <ul>
                <li>{localPro.limits?.locations} local y hasta {localPro.limits?.pointsPerLocation} puntos activos</li>
                <li>El cobro comienza desde la entrega operativa</li>
                <li>Más de {localPro.limits?.pointsPerLocation} puntos o varios locales: cotización</li>
              </ul>
            </article>

            <article className={styles.card} aria-labelledby="price-supports">
              <p className={styles.cardKicker}>Soportes · pago único</p>
              <h3 id="price-supports">Acrílico personalizado</h3>
              <ul className={styles.sizes}>
                {supports.map(s => (
                  <li key={s.id} className={styles.sizeRow}>
                    <span className={styles.sizeThumb}><SupportToken size={s.id} scale={2.2} /></span>
                    <span className={styles.sizeName}><b>{s.offer.name.replace("Soporte ", "")}</b> {s.offer.physical?.size}</span>
                    <b>{formatCLP(s.price)}</b>
                  </li>
                ))}
              </ul>
              <p className={styles.small}>Incluye {listText(includes)}.</p>
            </article>

            <article className={styles.card} aria-labelledby="price-packs">
              <p className={styles.cardKicker}>Packs Mini · pago único</p>
              <h3 id="price-packs">Para varias mesas</h3>
              <ul className={styles.sizes}>
                <li><span><b>Pack 3 Mini</b></span><b>{formatCLP(PACK_3_MINI_CLP)}</b></li>
                <li><span><b>Pack 5 Mini</b></span><b>{formatCLP(PACK_5_MINI_CLP)}</b></li>
              </ul>
              <p className={styles.small}>Solo soportes: no incluyen meses de licencia.</p>
            </article>

            <article className={`${styles.card} ${styles.cardStarter}`} aria-labelledby="price-starters">
              <p className={styles.cardKicker}>Ejemplos referenciales para empezar</p>
              <h3 id="price-starters">Soportes + primer mes de {localPro.name}</h3>
              <ul className={styles.sizes}>
                {starters.map(s => <li key={s.t}><span><b>{s.t}</b></span><b>{formatCLP(s.total)}</b></li>)}
              </ul>
              <p className={styles.small}>Incluye el primer mes de licencia. Luego {formatCLP(monthly)} mensuales. {TAX_NOTE}. Despacho e instalación no incluidos.</p>
              {!proOpen && <p className={styles.small}><b>Valores referenciales sujetos a disponibilidad comercial.</b> Consulta por WhatsApp antes de contratar.</p>}
            </article>
          </div>

          <ul className={styles.terms}>
            <li>Los soportes requieren una licencia {localPro.name} activa para funcionar.</li>
            <li>La instalación se cotiza aparte. El despacho se cobra según destino.</li>
            <li>La contratación se coordina directamente con nuestro equipo después de revisar tu propuesta.</li>
          </ul>
        </section>

        <section id="preguntas" className={`${styles.section} ${styles.wrap}`} aria-labelledby="faq-title">
          <h2 id="faq-title" className={styles.h2}>Preguntas frecuentes</h2>
          <div className={styles.faq}>
            {FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}
          </div>
        </section>
      </div>

    </div>
    </SiteShell>
  );
}
