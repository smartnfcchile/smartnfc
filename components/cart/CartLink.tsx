// B3.1 · Icono de carrito con contador (cantidad de unidades). Solo se muestra en Personas, Mascotas y el carrito.
"use client";
import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { cartCount, useCartItems } from "./cart-store";
import styles from "./cart.module.css";

export default function CartLink({ tone = "dark" }: { tone?: "dark" | "light" }) {
  const n = cartCount(useCartItems());
  return (
    <Link href="/carrito" className={`${styles.link} ${tone === "dark" ? styles.onDark : styles.onLight}`} aria-label={n ? `Carrito de demostración, ${n} ${n === 1 ? "unidad" : "unidades"}` : "Carrito de demostración, vacío"}>
      <ShoppingCart size={22} aria-hidden="true" />
      {n > 0 && <span className={styles.count} aria-hidden="true">{n > 99 ? "99+" : n}</span>}
    </Link>
  );
}
