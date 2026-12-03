// Encabezado comercial compartido. Componente de servidor, sin JavaScript propio: el menú móvil usa <details>.
// Líneas sin ruta publicada (`live: false`) se muestran como "Próximamente", sin enlace.
import Link from "next/link";
import { Building2, Cpu, Menu, PawPrint, Store, UserRound, X } from "lucide-react";
import SmartNFCLogo from "../brand/SmartNFCLogo";
import { SITE_ACCESS, SITE_LINES, type SiteLineId } from "../../content/site";
import CtaButton from "./CtaButton";
import CartLink from "../cart/CartLink";
import styles from "./site.module.css";

export const LINE_ICONS = { personas: UserRound, mascotas: PawPrint, locales: Store, empresas: Building2, soluciones: Cpu } as const satisfies Record<SiteLineId, unknown>;

export default function SiteHeader({ current, showCart = false }: { current?: SiteLineId; showCart?: boolean }) {
  return (
    <header className={styles.header}>
      <a href="#contenido" className={styles.skip}>Saltar al contenido</a>
      <div className={styles.headerRow}>
        <Link href="/" className={styles.logo} aria-label="SmartNFC, inicio"><SmartNFCLogo size={42} variant="dark" /></Link>

        <nav aria-label="Principal" className={styles.navDesktop}>
          {SITE_LINES.map(l => l.live
            ? <Link key={l.id} href={l.href} className={styles.navLink} aria-current={current === l.id ? "page" : undefined}>{l.label}</Link>
            : <span key={l.id} className={`${styles.navLink} ${styles.navOff}`} aria-disabled="true">{l.label}<small>Próximamente</small></span>)}
        </nav>

        <div className={styles.headerActions}>
          {showCart && <CartLink tone="dark" />}
          <Link href={SITE_ACCESS.login.href} className={styles.loginLink}>{SITE_ACCESS.login.label}</Link>
          <CtaButton href={SITE_ACCESS.whatsapp.href} variant="accent" external className={styles.headerCta}><span className={styles.ctaLong}>Hablar por </span>WhatsApp</CtaButton>
          <details className={styles.menu}>
            <summary className={styles.menuBtn} aria-label="Menú">
              <Menu className={styles.iconOpen} aria-hidden="true" size={24} /><X className={styles.iconClose} aria-hidden="true" size={24} />
            </summary>
            <nav aria-label="Menú móvil" className={styles.menuPanel}>
              <ul className={styles.menuList}>
                {SITE_LINES.map(l => {
                  const Icon = LINE_ICONS[l.id];
                  const body = <><Icon aria-hidden="true" size={22} /><span><b>{l.label}</b><small>{l.live ? l.short : "Próximamente"}</small></span></>;
                  return <li key={l.id}>{l.live
                    ? <Link href={l.href} className={styles.menuItem} aria-current={current === l.id ? "page" : undefined}>{body}</Link>
                    : <span className={`${styles.menuItem} ${styles.navOff}`} aria-disabled="true">{body}</span>}</li>;
                })}
              </ul>
              <div className={styles.menuExtra}>
                <Link href={SITE_ACCESS.activatePet.href} className={styles.menuLink}>{SITE_ACCESS.activatePet.label}</Link>
                <Link href={SITE_ACCESS.login.href} className={styles.menuLink}>{SITE_ACCESS.login.label}</Link>
              </div>
              <CtaButton href={SITE_ACCESS.whatsapp.href} variant="accent" external>{SITE_ACCESS.whatsapp.label}</CtaButton>
            </nav>
          </details>
        </div>
      </div>
    </header>
  );
}
