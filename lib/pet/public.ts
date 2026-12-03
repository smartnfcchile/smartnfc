import type { PetScanSource } from "@prisma/client";
import { checkRateLimit, isRateLimited } from "../rateLimit";
import { isPublicCodeShape, normalizeCode } from "./codes";
import { getPublicProfile, recordScan } from "./repo";
import { contactLinks } from "./contact-links";
import type { PublicPetView } from "../../components/pet/PetPublicCard";

// Superficie pública de /pet/[code]. Sin sesión. La IP solo se usa para limitar abuso y se
// guarda únicamente como hash con secreto (PublicRateLimit); no se almacena ubicación ni IP en claro.
// Toda respuesta no activa es idéntica: código inexistente, malformado, sin asignar, suspendido,
// reemplazado, retirado o solicitante limitado.
export type PublicPetResult = { state: "active"; code: string; pet: PublicPetView } | { state: "inactive" };
const INACTIVE = { state: "inactive" } as const;
const day = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long", timeZone: "America/Santiago" });

export async function resolvePublicPet(rawCode: string, ip: string): Promise<PublicPetResult> {
  const code = normalizeCode(String(rawCode ?? "").slice(0, 64));
  if (!(await checkRateLimit(ip, "PET_VIEW")).allowed) return INACTIVE;
  // Tras demasiados códigos fallidos, la IP deja de obtener fichas durante la ventana (anti-enumeración).
  if (await isRateLimited(ip, "PET_LOOKUP_MISS")) return INACTIVE;
  const profile = isPublicCodeShape(code) ? await getPublicProfile(code) : INACTIVE;
  if (profile.state !== "active") { await checkRateLimit(ip, "PET_LOOKUP_MISS"); return INACTIVE; }
  const p = profile.pet;
  return { state: "active", code, pet: {
    name: p.name, species: p.species, breed: p.breed, age: p.ageLabel, photo: p.photoUrl, photoAlt: `Foto de ${p.name}`,
    traits: p.traits, approach: p.approachTips, lost: p.isLost, lostSince: p.lostSince ? day.format(p.lostSince) : null, lostPlace: p.lostPlace,
    contacts: p.contacts.map((c, i) => {
      const links = contactLinks(c, p.name, p.isLost);
      return { id: String(i), name: c.name, relation: c.relation, phone: c.phone, whatsapp: !!links.whatsappHref, call: !!links.callHref, ...links };
    }),
  } };
}

// El origen solo se marca cuando la URL lo declara (QR del panel o URL grabada en la chapita);
// nunca se infiere. Una URL marcada puede copiarse, por eso se registra como "MARKED".
export const scanSource = (s: unknown): PetScanSource => s === "qr" ? "QR_MARKED" : s === "nfc" ? "NFC_MARKED" : "UNKNOWN";

// Lectura humana: la dispara el navegador del visitante tras mostrar la ficha (no precargas ni bots sin JS).
// Una por IP y chapita cada 30 minutos; códigos inválidos o inactivos no registran nada.
export async function registerPublicScan(rawCode: string, ip: string, source: PetScanSource) {
  const code = normalizeCode(String(rawCode ?? "").slice(0, 64));
  if (!isPublicCodeShape(code) || await isRateLimited(ip, "PET_LOOKUP_MISS")) return false;
  if (!(await checkRateLimit(ip, "PET_SCAN", code)).allowed) return false;
  return recordScan(code, source);
}

// IP del solicitante para los límites Pet. No confía en cabeceras que el cliente pueda fijar:
// - en Vercel usa x-vercel-forwarded-for / x-real-ip, que la plataforma sobrescribe en cada solicitud;
// - fuera de Vercel solo usa x-forwarded-for si PET_TRUST_PROXY_HEADERS=1 (proxy propio de confianza) y no es
//   producción; en otro caso todas las solicitudes comparten la clave "local" (más restrictivo, nunca más laxo).
export function clientIp(h: Headers, env: Record<string, string | undefined> = process.env) {
  const first = (v: string | null) => v?.split(",")[0]?.trim() || "";
  if (env.VERCEL === "1") return first(h.get("x-vercel-forwarded-for")) || first(h.get("x-real-ip")) || "unknown";
  if (env.PET_TRUST_PROXY_HEADERS === "1" && env.VERCEL_ENV !== "production") return first(h.get("x-forwarded-for")) || "unknown";
  return "local";
}
