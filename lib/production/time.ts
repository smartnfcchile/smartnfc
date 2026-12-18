// Horas de producción: SIEMPRE en hora de Chile, igual en el servidor (Vercel, UTC) y en el teléfono.
// Sin esto, el texto generado en el servidor (UTC) y el generado en el navegador (hora local) se mezclaban en pantalla.
export const PRODUCTION_TIME_ZONE = "America/Santiago";
const dateTime = new Intl.DateTimeFormat("es-CL", { timeZone: PRODUCTION_TIME_ZONE, day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const time = new Intl.DateTimeFormat("es-CL", { timeZone: PRODUCTION_TIME_ZONE, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const toDate = (v: Date | string) => (v instanceof Date ? v : new Date(v));
/** «16-12-2026, 16:49» en hora de Chile. */
export const chileDateTime = (v: Date | string) => dateTime.format(toDate(v));
/** «16:49:35» en hora de Chile. */
export const chileTime = (v: Date | string) => time.format(toDate(v));
/** Para CSV: «2026-12-16 16:49:35» en hora de Chile (sin depender del formato regional). */
export function chileIso(v: Date | string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: PRODUCTION_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })
    .formatToParts(toDate(v)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}
