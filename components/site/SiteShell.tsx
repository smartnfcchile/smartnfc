// Envoltura de páginas comerciales: define los tokens visuales y la estructura encabezado + contenido + pie.
import type { ReactNode } from "react";
import SiteFooter from "./SiteFooter";
import SiteHeader from "./SiteHeader";
import type { SiteLineId } from "../../content/site";
import styles from "./site.module.css";

import { cartEnabled } from "../../lib/cart/rules";

/** C1.1: encabezado y pie únicos en todas las páginas comerciales; el carrito de cotización aparece en todas mientras esté habilitado. */
export default function SiteShell({ current, children }: { current?: SiteLineId; cart?: boolean; children: ReactNode }) {
  return (
    <div className={styles.shell}>
      <SiteHeader current={current} showCart={cartEnabled()} />
      <main id="contenido" tabIndex={-1}>{children}</main>
      <SiteFooter />
    </div>
  );
}
