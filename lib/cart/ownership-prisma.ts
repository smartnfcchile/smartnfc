// B3.2 · Consultas de titularidad en la base (solo lectura) y sesión. Solo servidor: lo importan las rutas del carrito
// de forma diferida. Filtra siempre por usuario Y empresa de la sesión (multiempresa).
import { prisma } from "../prisma";
import { getCurrentUserContext } from "../permissions";
import type { OwnershipLookup, SessionUser } from "./ownership";

export const prismaOwnershipLookup: OwnershipLookup = {
  cardsOf: (u: SessionUser) => prisma.card.findMany({ where: { userId: u.id, companyId: u.companyId, isActive: true }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 50 })
    .then(r => r.map(c => ({ id: c.id, label: c.name }))),
  petsOf: (u: SessionUser) => prisma.pet.findMany({ where: { ownerUserId: u.id, companyId: u.companyId, archivedAt: null, tags: { some: { status: { in: ["ACTIVE", "SUSPENDED"] } } } }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 50 })
    .then(r => r.map(p => ({ id: p.id, label: p.name }))),
};

/** Usuario de la sesión revalidado en la base, o null si no hay sesión válida. */
export async function sessionUserOrNull(): Promise<SessionUser | null> {
  try { const u = await getCurrentUserContext(); return { id: u.id, companyId: u.companyId }; } catch { return null; }
}
