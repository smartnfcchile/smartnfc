import { getPanelData, type PetActor } from "./repo";
import type { Pet, TagStatus } from "./panel-types";

// Traduce los datos persistidos al modelo de vista del panel (sin hashes ni datos internos de la chapita).
type PanelRow = Awaited<ReturnType<typeof getPanelData>>[number];
const TZ = "America/Santiago";
const day = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long", timeZone: TZ });
const dateTime = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });

export function toPanelPet(p: PanelRow): Pet {
  const status: TagStatus = p.tag?.status === "ACTIVE" ? "activa" : p.tag?.status === "SUSPENDED" ? "pausada" : "sin-vincular";
  return {
    id: p.id, name: p.name, species: p.species, breed: p.breed ?? "", age: p.ageLabel ?? "",
    photo: p.photoUrl, photoAlt: `Foto de ${p.name}`, traits: p.traits, approach: p.approachTips,
    lost: p.isLost, lostPlace: p.lostPlace ?? "", lostSince: p.lostSince ? day.format(p.lostSince) : "",
    tag: { id: p.tag?.id, status, code: p.tag?.publicCode ?? "", lastRead: p.stats.lastScanAt ? dateTime.format(p.stats.lastScanAt) : "Sin lecturas" },
    contacts: p.contacts.map(c => ({
      id: c.id, name: c.name, relation: c.relation ?? "", phone: c.phone,
      whatsapp: c.allowWhatsapp, call: c.allowCall, visible: c.showPublic, revoked: !!c.consentRevokedAt,
    })),
    visibility: { breed: p.showBreed, age: p.showAge, traits: p.showTraits, approach: p.showApproach },
    reads7d: p.stats.reads7d, reads30d: p.stats.last30Days, readsTotal: p.stats.total,
  };
}

// Uso exclusivo del servidor con un actor obtenido de la sesión (nunca exportar desde "use server").
export async function loadPanel(actor: PetActor) {
  return (await getPanelData(actor)).map(toPanelPet);
}
