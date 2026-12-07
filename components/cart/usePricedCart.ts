// B3.2 · Pide al servidor el cálculo del carrito (precios, tramos, personalización, entrega y requisitos).
// Envía solo ids, cantidades, opciones de diseño, modalidad de entrega y, para reposiciones, la unidad elegida.
// Nunca envía datos del comprador.
"use client";
import { useEffect, useState } from "react";
import type { PricedCart } from "../../lib/cart/rules";
import { pricingItems, type StoredItem } from "./cart-store";

export type PricedState = { kind: "loading" } | { kind: "ok"; cart: PricedCart } | { kind: "error"; message: string };

export function usePricedCart(items: readonly StoredItem[], extra: { delivery?: "pickup" | "local" | "shipping" | null; commune?: string; replacementUnits?: { card?: string; pet?: string } } = {}): PricedState {
  const [state, setState] = useState<PricedState>({ kind: "loading" });
  const priced = pricingItems(items);
  const key = JSON.stringify([priced, extra]);
  useEffect(() => {
    if (!items.length) return;
    const ctrl = new AbortController();
    fetch("/api/public/cart", { method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", signal: ctrl.signal, body: JSON.stringify({ items: priced, ...extra }) })
      .then(async r => {
        const data = await r.json().catch(() => ({}));
        if (r.ok && data.cart) setState({ kind: "ok", cart: data.cart });
        else setState({ kind: "error", message: Array.isArray(data.errors) ? data.errors.join(" ") : "No pudimos calcular el carrito." });
      })
      .catch(e => { if ((e as Error).name !== "AbortError") setState({ kind: "error", message: "No pudimos conectar con SmartNFC." }); });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return state;
}
