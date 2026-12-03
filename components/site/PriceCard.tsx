// Tarjeta de producto/plan alimentada por el catálogo central: nombre, precios, condiciones y una acción según el canal.
// No simula compra: con `salesAction` = "request" o "quote" el botón lleva a una solicitud (p. ej. WhatsApp).
import { getCatalogEntry, salesAction, type CatalogId } from "../../lib/commercial/catalog";
import CtaButton from "./CtaButton";
import PriceTag from "./PriceTag";
import styles from "./site.module.css";

type Props = {
  id: CatalogId;
  /** Destino de la solicitud comercial (WhatsApp u otro). */
  requestHref: string;
  requestLabel?: string;
  /** Texto de apoyo opcional bajo el precio. */
  note?: string;
  /** Oculta las condiciones internas del catálogo (útil cuando la landing trae su propio texto). */
  hideConditions?: boolean;
};

export default function PriceCard({ id, requestHref, requestLabel, note, hideConditions }: Props) {
  const e = getCatalogEntry(id);
  const action = salesAction(id);
  const label = requestLabel ?? (action === "quote" ? "Solicitar propuesta" : "Consultar por WhatsApp");
  return (
    <article className={`${styles.card} ${styles.priceCard}`}>
      <div className={styles.cardBody}>
        <h3 className={styles.cardTitle}>{e.name}</h3>
        {e.prices.map((p, i) => <PriceTag key={i} price={p} />)}
        {note ? <p className={styles.priceNote}>{note}</p> : null}
        {!hideConditions && e.conditions.length ? <ul className={styles.priceList}>{e.conditions.map(c => <li key={c}>{c}</li>)}</ul> : null}
        {/* Compra online: aún no existe. El botón de compra se agregará cuando salesAction devuelva "checkout". */}
        <CtaButton href={requestHref} variant="primary" external>{label}</CtaButton>
      </div>
    </article>
  );
}
