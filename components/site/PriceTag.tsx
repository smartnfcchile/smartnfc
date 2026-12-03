// Presenta un precio del catálogo con su base de impuesto: "IVA incluido" o "+ IVA" (neto). Nunca muestra un monto sin base.
import { formatCLP } from "../../lib/commercial/public-offers";
import type { PriceView } from "../../lib/commercial/catalog";
import styles from "./site.module.css";

export default function PriceTag({ price }: { price: PriceView }) {
  if (price.kind !== "amount") return <p className={styles.pricePending}>{price.text}</p>;
  const net = price.taxBasis === "net";
  return (
    <div className={styles.price}>
      <span className={styles.priceAmount}>{price.text}</span>
      <span className={styles.priceUnit}>/ {price.unit}</span>
      <span className={`${styles.taxBadge} ${net ? styles.taxNet : ""}`}>{net ? "+ IVA" : price.taxLabel}</span>
      {price.netReferenceClp !== undefined ? <p className={styles.priceNet}>Valor neto referencial: {formatCLP(price.netReferenceClp)} + IVA</p> : null}
    </div>
  );
}
