// B3.1 · Botón para agregar un producto al carrito de demostración. No envía datos ni precios: solo el id.
"use client";
import { useState } from "react";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { addToCart, type StoredItem } from "./cart-store";
import styles from "./cart.module.css";

export default function AddToCartButton({ id, label, ariaLabel }: { id: StoredItem["id"]; label: string; ariaLabel?: string }) {
  const [added, setAdded] = useState(false);
  return (
    <span>
      <button type="button" className={styles.add} aria-label={ariaLabel} onClick={() => { addToCart(id); setAdded(true); }}>
        <ShoppingCart size={18} aria-hidden="true" />{label}
      </button>
      <span role="status" className={styles.added}>{added ? <>Agregado. <Link href="/carrito">Ver carrito</Link></> : null}</span>
    </span>
  );
}
