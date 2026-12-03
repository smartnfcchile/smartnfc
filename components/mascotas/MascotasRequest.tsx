"use client";
// B2 · Compra asistida de chapitas: elegir producto y cantidad, y registrar la solicitud (sin cobro ni checkout).
// Oculto mientras el registro comercial no esté habilitado (el panel devuelve null).
import { useState } from "react";
import CommercialRequestPanel from "../commercial/CommercialRequestPanel";
import { commercialRequestsEnabled } from "../../content/legal/commercial-requests";
import styles from "./mascotas.module.css";

export default function MascotasRequest({ products }: { products: readonly { id: string; name: string; price: string }[] }) {
  const [product, setProduct] = useState(products[0]?.id ?? "PET_TAG");
  const [qty, setQty] = useState(1);
  if (!commercialRequestsEnabled() || !products.length) return null;
  const name = products.find(p => p.id === product)?.name ?? "";
  return (
    <div className={styles.request}>
      <div className={styles.requestPick}>
        <label>Producto
          <select value={product} onChange={e => setProduct(e.target.value)}>{products.map(p => <option key={p.id} value={p.id}>{p.name} · {p.price}</option>)}</select>
        </label>
        <label>Cantidad
          <input type="number" min={1} max={50} value={qty} onChange={e => setQty(Math.min(50, Math.max(1, Math.trunc(Number(e.target.value)) || 1)))} />
        </label>
      </div>
      <CommercialRequestPanel key={`${product}-${qty}`} whatsappMessage={`Hola, quiero adquirir ${qty} × ${name} de SmartNFC Pet.`}
        draft={{ line: "MASCOTAS", type: "PURCHASE", product, quantity: qty, answers: { producto: name, cantidad: qty }, origin: "/mascotas" }} />
    </div>
  );
}
