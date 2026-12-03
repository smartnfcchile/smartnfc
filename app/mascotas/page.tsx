import type { Metadata } from "next";
// Sin checkout real (salesAction("PET_TAG") !== "checkout"): la compra es asistida por WhatsApp. Sin precios inventados.
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowRight, BellRing, Check, PawPrint, Heart, Lock, MessageCircle, Nfc, PencilLine, Phone, Smartphone, UserRound, type LucideIcon } from "lucide-react";
import { CtaBand, CtaButton, Hero, Section, SectionHeading, SiteShell } from "../../components/site";
import MascotasDemo from "../../components/mascotas/MascotasDemo";
import PartnerCta from "../../components/mascotas/PartnerCta";
import MascotasRequest from "../../components/mascotas/MascotasRequest";
import styles from "../../components/mascotas/mascotas.module.css";
import { MASCOTAS_ASSETS as A } from "../../content/mascotas/assets";
import { MASCOTAS_BENEFITS, MASCOTAS_INCLUDED, MASCOTAS_PARTNER_POINTS, MASCOTAS_STEPS, WA_BUY } from "../../content/mascotas/landing";
import { SITE_ACCESS } from "../../content/site";
import { getCatalogEntry } from "../../lib/commercial/catalog";
import AddToCartButton from "../../components/cart/AddToCartButton";
import { cartEnabled } from "../../lib/cart/rules";

// Landing SmartNFC Mascotas. En producción responde 404 hasta autorizar su publicación
// (MASCOTAS_LANDING_ENABLED=1); localmente (`npm run dev`) está disponible. Mientras tanto no se indexa.
export const metadata: Metadata = {
  title: "SmartNFC Mascotas | Su camino de vuelta a casa",
  description: "Chapita inteligente con NFC y QR que abre la ficha de tu mascota: quien la encuentra te avisa por WhatsApp o llamada, sin instalar nada.",
  alternates: { canonical: "/mascotas" },
  robots: { index: false, follow: false },
};

const VARIANT_NOTES: Record<"PET_TAG" | "PET_TAG_CUSTOM" | "PET_TAG_REPLACEMENT", string> = {
  PET_TAG: "Diseño SmartNFC con NFC y QR. Ficha en línea y alerta de extravío incluidas.",
  PET_TAG_CUSTOM: "Lo mismo que la estándar, con personalización que coordinamos contigo al cotizar.",
  PET_TAG_REPLACEMENT: "Si tu chapita se pierde o daña. Tu mascota conserva su misma ficha.",
};
const ILLUSTRATIVE = "Imagen ilustrativa";
const FAQ = [
  ["¿Necesita batería?", "No. La chapita no tiene batería ni se carga: el celular que la acerca le da la energía para leerla por NFC. El QR funciona con cualquier cámara."],
  ["¿Es un dispositivo GPS?", "No. SmartNFC Pet no realiza rastreo GPS ni muestra la ubicación de tu mascota en tiempo real. Funciona cuando alguien la encuentra y acerca su celular o escanea el QR."],
  ["¿Cómo contacto al tutor?", "Quien encuentra a la mascota abre su ficha y puede escribir por WhatsApp o llamar al tutor con un toque, sin instalar aplicaciones."],
  ["¿Puedo actualizar la información?", "Sí. Editas la ficha de tu mascota cuando lo necesites (teléfonos, cuidados, modo extravío) y la chapita sigue siendo la misma."],
] as const;

const BENEFIT_ICONS: Record<(typeof MASCOTAS_BENEFITS)[number]["icon"], LucideIcon> = { smartphone: Smartphone, phone: Phone, pencil: PencilLine, bell: BellRing, nfc: Nfc, lock: Lock };

export default function MascotasPage() {
  if (process.env.VERCEL_ENV === "production" && process.env.MASCOTAS_LANDING_ENABLED !== "1") notFound();
  // Precios públicos de la línea (tarifario:2026-12-02). Las ofertas reservadas (programa para negocios) no muestran montos.
  const offers = (["PET_TAG", "PET_TAG_CUSTOM", "PET_TAG_REPLACEMENT"] as const).map(getCatalogEntry);
  const from = offers[0].prices[0];
  return (
    <SiteShell current="mascotas">
      <Hero id="m-h1" tone="warm" eyebrow="SmartNFC Mascotas" title={<>Su camino de vuelta a <span>casa.</span></>}
        lead="Una chapita inteligente que ayuda a conectar a tu mascota con su familia. Con solo acercar un celular o escanear su QR."
        actions={<><CtaButton href="#catalogo" variant="accent"><PawPrint size={18} aria-hidden="true" />Quiero mi chapita</CtaButton><CtaButton href="#como" variant="ghost">Ver cómo funciona</CtaButton></>}
        extra={<>{from.kind === "amount" ? <p className={styles.heroPrice}><b>Desde {from.text}</b> · Sin mensualidad obligatoria</p> : null}¿Ya tienes tu chapita? <Link href={SITE_ACCESS.activatePet.href}>Activar chapita</Link></>}
        badges={[{ icon: Smartphone, label: "Sin instalar aplicaciones" }, { icon: UserRound, label: "Ficha en línea" }, { icon: Nfc, label: "NFC y QR" }]}
        image={A.hero} imageNote={ILLUSTRATIVE} />

      <Section className={styles.compact} id="como" labelledBy="m-como" tone="cream">
        <SectionHeading id="m-como" align="center" eyebrow="Cómo funciona" title="Activa, protege y reencuentra." />
        <ol className={styles.steps}>
          {MASCOTAS_STEPS.map((s, i) => { const a = A[s.asset]; return (
            <li key={s.t} className={styles.step}>
              <div className={styles.stepMedia}><Image src={a.file} alt={a.alt} width={a.width} height={a.height} sizes="(max-width: 899px) 100vw, 220px" loading="lazy" /><span className={styles.photoNote}>{ILLUSTRATIVE}</span></div>
              <div><h3><span aria-hidden="true">{i + 1}</span>{s.t}</h3><p>{s.d}</p></div>
            </li>); })}
        </ol>
      </Section>

      <Section className={styles.compact} id="demo" labelledBy="m-demo" tone="white">
        <MascotasDemo>
          <SectionHeading id="m-demo" eyebrow="Demostración" title="Así ve la ficha quien encuentra a tu mascota."
            lead="Cambia entre la ficha normal y el modo extravío para ver cómo cambia la información." />
          <ul className={styles.demoList}>
            <li><MessageCircle size={20} aria-hidden="true" /><span><b>Contacto en un toque</b>WhatsApp o llamada directa al tutor.</span></li>
            <li><BellRing size={20} aria-hidden="true" /><span><b>Modo extravío visible</b>Un aviso claro para quien la encuentra.</span></li>
            <li><Heart size={20} aria-hidden="true" /><span><b>Cómo acercarse</b>Carácter y cuidados de tu mascota.</span></li>
          </ul>
        </MascotasDemo>
      </Section>

      <Section className={styles.compact} labelledBy="m-hip" tone="warm" tight>
        <div className={styles.hip}>
          <div className={styles.hipMedia}><Image src={A.hipolito.file} alt={A.hipolito.alt} width={A.hipolito.width} height={A.hipolito.height} sizes="(max-width: 899px) 100vw, 520px" loading="lazy" /></div>
          <div className={styles.hipText}>
            <p className={styles.kicker}><Heart size={16} aria-hidden="true" /> Nuestra historia</p>
            <h2 id="m-hip">Hipólito, donde comenzó nuestra historia.</h2>
            <p>Hipólito es parte de nuestra familia y fue la primera mascota registrada en SmartNFC Pet. Porque sabemos lo que significa querer proteger a quienes nos acompañan cada día, creamos una forma sencilla de ayudarles a encontrar el camino de vuelta a casa.</p>
          </div>
        </div>
      </Section>

      <Section className={styles.compact} id="catalogo" labelledBy="m-cat" tone="white">
        <div className={styles.product}>
          <div className={styles.productMedia}><Image src={A.chapita.file} alt={A.chapita.alt} width={A.chapita.width} height={A.chapita.height} sizes="(max-width: 899px) 100vw, 700px" loading="lazy" /><span className={styles.photoNote}>{ILLUSTRATIVE}</span></div>
          <div className={styles.productBody}>
            <SectionHeading id="m-cat" eyebrow="Chapita inteligente" title="Chapita inteligente SmartNFC Pet" lead="Chapita NFC + QR enlazada a la ficha en línea de tu mascota." />
            <ul className={styles.variants} aria-label="Precios">{offers.map(o => { const p = o.prices[0]; return (
              <li key={o.id} className={styles.variantRow}>
                <span className={styles.variantInfo}><b>{o.name}</b><small>{VARIANT_NOTES[o.id as keyof typeof VARIANT_NOTES]}</small></span>
                {p.kind === "amount" ? <span className={styles.variantPrice}><strong>{p.text}</strong> {p.taxLabel}</span> : <span>{p.text}</span>}
                {cartEnabled() && <AddToCartButton id={o.id as keyof typeof VARIANT_NOTES} label="Agregar" ariaLabel={`Agregar ${o.name.toLowerCase()} al carrito`} />}
              </li>); })}</ul>
            <ul className={styles.included} aria-label="Incluye">{MASCOTAS_INCLUDED.map(t => <li key={t}><Check size={16} aria-hidden="true" />{t}</li>)}</ul>
            <div className={styles.productActions}>
              <CtaButton href={WA_BUY} variant="accent" external><PawPrint size={18} aria-hidden="true" />Quiero mi chapita</CtaButton>
            </div>
            <MascotasRequest products={offers.flatMap(o => { const p = o.prices[0]; return p.kind === "amount" ? [{ id: o.id, name: o.name, price: p.text }] : []; })} />
            <p className={styles.productNote}>¿Ya la tienes? <Link href={SITE_ACCESS.activatePet.href}>Activa tu chapita aquí</Link>.</p>
          </div>
        </div>
      </Section>

      <Section className={styles.compact} labelledBy="m-ben" tone="cream">
        <SectionHeading id="m-ben" align="center" eyebrow="Beneficios" title="Tranquilidad para ti, claridad para quien la encuentra." />
        <ul className={styles.benefits}>{MASCOTAS_BENEFITS.map(b => { const I = BENEFIT_ICONS[b.icon]; return (
          <li key={b.t}><span className={styles.benIcon} aria-hidden="true"><I size={22} /></span><span><b>{b.t}</b>{b.d}</span></li>); })}</ul>
      </Section>

      <Section className={styles.compact} labelledBy="m-vet" tone="warm">
        <div className={styles.partner}>
          <div className={styles.partnerMedia}><Image src={A.partners.file} alt={A.partners.alt} width={A.partners.width} height={A.partners.height} sizes="(max-width: 899px) 100vw, 640px" loading="lazy" /><span className={styles.photoNote}>{ILLUSTRATIVE}</span></div>
          <div className={styles.partnerText}>
            <SectionHeading id="m-vet" eyebrow="Para negocios · Veterinarias y pet shops" title="Conviértete en un aliado de SmartNFC Pet." />
            <ul>{MASCOTAS_PARTNER_POINTS.map(p => <li key={p}><ArrowRight size={16} aria-hidden="true" />{p}</li>)}</ul>
            <PartnerCta />
          </div>
        </div>
      </Section>

      <Section className={styles.compact} id="preguntas" labelledBy="m-faq" tone="cream">
        <SectionHeading id="m-faq" align="center" eyebrow="Preguntas frecuentes" title="Lo que más nos preguntan." />
        <div className={styles.faq}>{FAQ.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
      </Section>

      <CtaBand id="m-cta" tone="warm" image={A.cierre} title={<>Una chapita puede cambiar <span>el final de la historia.</span></>}
        text="Protege a tu mascota con una ficha que cualquiera puede abrir desde su celular.">
        <CtaButton href="#catalogo" variant="accent"><PawPrint size={18} aria-hidden="true" />Quiero proteger a mi mascota</CtaButton>
        <CtaButton href={SITE_ACCESS.activatePet.href} variant="ghost">Activar mi chapita</CtaButton>
      </CtaBand>
    </SiteShell>
  );
}
