// Envoltura de páginas comerciales: define los tokens visuales y la estructura encabezado + contenido + pie.
import type { ReactNode } from "react";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import type { SiteLineId } from "../../content/site";
import styles from "./site.module.css";

import { cartEnabled } from "../../lib/cart/rules";

/** B3.1: el icono del carrito de demostración solo aparece en Mascotas y en el carrito (Personas tiene su propio encabezado). */
export default function SiteShell({ current, cart = false, children }: { current?: SiteLineId; cart?: boolean; children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <SiteHeader current={current} showCart={cartEnabled() && (cart || current === "mascotas")} />
      <main id="contenido" tabIndex={-1}>{children}</main>
      <SiteFooter />
    </div>
  );
}
