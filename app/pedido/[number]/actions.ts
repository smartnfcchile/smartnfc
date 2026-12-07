"use server";
// D1 · Aceptación del total definitivo por el cliente, con su enlace privado y temporal. Sin sesión: la autorización es
// el token del enlace (HMAC). Exige la versión y el monto que el cliente vio; límite por IP; sin datos personales en logs.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { checkRateLimit } from "../../../lib/rateLimit";
import { ordersEnabled } from "../../../lib/orders/rules";
import { TotalAcceptanceError, acceptTotal } from "../../../lib/orders/delivery-service";

const str = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" ? v.slice(0, 80) : ""; };

export async function acceptTotalAction(form: FormData) {
  const number = str(form, "number"), token = str(form, "t");
  const version = Number(str(form, "version")), totalClp = Number(str(form, "total"));
  if (!ordersEnabled() || !/^SNFC-\d{4}-\d{6,}$/.test(number) || !/^[A-Za-z0-9_-]{43}$/.test(token)) redirect("/");
  const back = (q: string) => `/pedido/${encodeURIComponent(number)}?t=${token}&${q}`;
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
  if (!(await checkRateLimit(ip, "PUBLIC_ORDER_REVIEW")).allowed) redirect(back("error=" + encodeURIComponent("Demasiados intentos. Espera unos minutos.")));
  let error = "";
  try {
    if (!Number.isInteger(version) || !Number.isInteger(totalClp)) throw new TotalAcceptanceError("Solicitud no válida.", 400);
    await acceptTotal(number, token, { version, totalClp });
  } catch (e) {
    if (!(e instanceof TotalAcceptanceError)) console.error("public-order-review: aceptación fallida");
    error = e instanceof TotalAcceptanceError ? e.message : "No pudimos registrar tu aceptación. Intenta nuevamente.";
  }
  redirect(back(error ? `error=${encodeURIComponent(error)}` : "ok=1"));
}
