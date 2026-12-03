// Pie de página comercial compartido. Mismas reglas de enlaces que el encabezado.
import Link from "next/link";
import SmartNFCLogo from "../brand/SmartNFCLogo";
import SocialLinks from "../brand/SocialLinks";
import { SITE_ACCESS, SITE_LINES } from "../../content/site";
import { PRIVACY_CONTROLLER } from "../../content/legal/privacy";
import styles from "./site.module.css";

export default function SiteFooter() {
  return (
    <footer className={styles.footer}>
      <div className={`${styles.wrap} ${styles.footerGrid}`}>
        <div>
          <SmartNFCLogo size={45} variant="dark" />
          <p className={styles.footerLead}>Conectamos el mundo físico con el digital.</p>
          <SocialLinks tone="light" />
        </div>
        <nav aria-label="Líneas SmartNFC" className={styles.footerNav}>
          <b>Soluciones</b>
          {SITE_LINES.map(l => l.live
            ? <Link key={l.id} href={l.href}>{l.label}</Link>
            : <span key={l.id} className={styles.navOff} aria-disabled="true">{l.label} · Próximamente</span>)}
        </nav>
        <nav aria-label="Accesos y recursos" className={styles.footerNav}>
          <b>Accesos</b>
          <Link href={SITE_ACCESS.activatePet.href}>{SITE_ACCESS.activatePet.label}</Link>
          <Link href={SITE_ACCESS.login.href}>{SITE_ACCESS.login.label}</Link>
          <Link href={SITE_ACCESS.blog.href}>{SITE_ACCESS.blog.label}</Link>
          <a href={SITE_ACCESS.whatsapp.href} target="_blank" rel="noopener noreferrer">Contacto por WhatsApp</a>
          <Link href={SITE_ACCESS.privacy.href} prefetch={false}>{SITE_ACCESS.privacy.label}</Link>
        </nav>
        <div className={styles.footerContact}>
          <b>Contacto comercial</b>
          <p>Cotizaciones, demostraciones y pedidos.</p>
          <a href={SITE_ACCESS.whatsapp.href} target="_blank" rel="noopener noreferrer" className={styles.footerWa}>WhatsApp {PRIVACY_CONTROLLER.whatsappDisplay}</a>
          <a href={`mailto:${PRIVACY_CONTROLLER.email}`}>{PRIVACY_CONTROLLER.email}</a>
        </div>
      </div>
      <div className={styles.wrap}><p className={styles.footerBottom}>© 2026 SmartNFC · Valdivia, Chile</p></div>
    </footer>
  );
}
