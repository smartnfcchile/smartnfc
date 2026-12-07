import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, MessageCircle, Nfc } from "lucide-react";
import KeychainTap from "../../components/experience/KeychainTap";
import SiteLogo from "../../components/site/SiteLogo";
import ShareButton from "../../components/experience/ShareButton";
import styles from "../../components/experience/experience.module.css";
import { EXPERIENCE_ITEMS, EXPERIENCE_SHARE, EXPERIENCE_WHATSAPP } from "../../content/experience";
import { SOCIAL_LINKS } from "../../content/social";
import { keychainId, withKeychain, type SearchParams } from "../../lib/experience/navigation";

// SmartNFC Experience (E1, solo diseño visual). Página estática, sin base de datos. No indexar hasta aprobar.
export const metadata: Metadata = {
  title: "SmartNFC Experience",
  description: EXPERIENCE_SHARE.text,
  alternates: { canonical: "/experiencia" },
  robots: { index: false, follow: false },
};

const FOOTER_SOCIAL = SOCIAL_LINKS.filter(s => ["facebook", "instagram", "tiktok"].includes(s.id));
const SHOW_PENDING = process.env.NODE_ENV !== "production";

export default async function ExperienciaPage({ searchParams }: { searchParams: SearchParams }) {
  // Identificador del llavero (E3): se conserva en los enlaces a las experiencias.
  const k = keychainId((await searchParams).k);
  return (
    <main className={styles.page}>
      <header className={styles.hero}>
        <div className={`${styles.logo} ${styles.logoHero}`}><SiteLogo height={28} priority /></div>
        <div className={styles.heroGrid}>
        <div className={styles.heroCopy}>
        <p className={styles.kicker}><Nfc size={16} aria-hidden /> SmartNFC Experience</p>
        <h1 className={styles.title}>Esto es solo un llavero.<span className={styles.titleHi}>Hasta que lo acercas a tu celular</span></h1>
        <p className={styles.lead}>Una sola tecnología. Cuatro experiencias reales. Infinitas posibilidades.</p>
        <div className={styles.heroCtas}>
          <a href="#experiencias" className={styles.btnPrimary}>Ver experiencias <ArrowRight size={18} aria-hidden /></a>
          <a href={EXPERIENCE_WHATSAPP} target="_blank" rel="noopener noreferrer" className={styles.btnGhost}>
            <MessageCircle size={18} aria-hidden /> Hablar por WhatsApp
          </a>
        </div>
        </div>
        <KeychainTap className={styles.heroArt} />
        </div>
      </header>

      <section id="experiencias" className={styles.section} aria-labelledby="exp-h">
        <h2 id="exp-h" className={styles.h2}>Cuatro experiencias</h2>
        <ul className={styles.grid}>
          {EXPERIENCE_ITEMS.map((x, i) => (
            <li key={x.id} className={styles.card}>
              <div className={styles.media}>
                <Image src={x.image.src} alt={x.image.alt} fill loading={i < 2 ? "eager" : undefined} sizes="(max-width: 699px) 100vw, 50vw" className={x.id === "pet" ? `${styles.img} ${styles.imgTop}` : styles.img} />
                <span className={styles.num}>{i + 1}</span>
              </div>
              <div className={styles.body}>
                <span className={styles.tag}>{x.tag}</span>
                <h3 className={styles.h3}>{x.title}</h3>
                <p className={styles.text}>{x.text}</p>
                {x.href ? (
                  <Link href={withKeychain(x.href, k)} data-experience={x.id} className={styles.cardCta}>{x.cta} <ArrowRight size={16} aria-hidden /></Link>
                ) : (
                  <span className={styles.cardCtaOff} aria-disabled="true">
                    {x.cta}{SHOW_PENDING && x.pendingNote ? <em className={styles.pending}>{x.pendingNote}</em> : <em className={styles.pending}>Próximamente</em>}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.contact} aria-labelledby="ct-h">
        <h2 id="ct-h" className={styles.h2}>¿Qué podríamos crear para tu empresa?</h2>
        <p className={styles.lead}>Te ayudamos a elegir la solución SmartNFC adecuada. Escríbenos y cotizamos sin compromiso.</p>
        <div className={styles.heroCtas}>
          <a href={EXPERIENCE_WHATSAPP} target="_blank" rel="noopener noreferrer" className={styles.btnWa}>
            <MessageCircle size={18} aria-hidden /> Contactar por WhatsApp
          </a>
          <ShareButton title={EXPERIENCE_SHARE.title} text={EXPERIENCE_SHARE.text} />
        </div>
        <ul className={styles.social} aria-label="Redes sociales de SmartNFC">
          {FOOTER_SOCIAL.map(s => (
            <li key={s.id}>
              <a href={s.href} target="_blank" rel="noopener noreferrer" aria-label={s.label} className={styles.socialLink}>
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden fill="currentColor"><path d={s.path} /></svg>
                <span>{s.label}</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <footer className={styles.footer}>
        <div className={`${styles.logo} ${styles.logoFoot}`}><SiteLogo height={20} /></div>
        <p>© {new Date().getFullYear()} SmartNFC Chile · <Link href="/">smartnfc.cl</Link> · <Link href="/privacidad">Privacidad</Link></p>
      </footer>
    </main>
  );
}
