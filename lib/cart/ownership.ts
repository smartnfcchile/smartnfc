// B3.2 · Titularidad para reposiciones (solo lectura). Reutiliza la autenticación existente: la sesión se revalida con
// getCurrentUserContext (usuario y empresa activos). Nunca modifica perfiles, chapitas, activaciones ni licencias.
// - Tarjeta: el titular es el usuario dueño del perfil (Card.userId, misma empresa).
// - Chapita: el tutor autorizado es el dueño de la mascota (Pet.ownerUserId, misma empresa) con una chapita vigente.
// Sin sesión no hay verificación: una reposición nunca se compra como invitado.
export type ReplacementKind = "card" | "pet";
export type OwnedUnit = { id: string; label: string };
export type SessionUser = { id: string; companyId: string };
export interface OwnershipLookup {
  cardsOf(user: SessionUser): Promise<OwnedUnit[]>;
  petsOf(user: SessionUser): Promise<OwnedUnit[]>;
}

export async function replaceableUnits(lookup: OwnershipLookup, user: SessionUser): Promise<Record<ReplacementKind, OwnedUnit[]>> {
  const [card, pet] = await Promise.all([lookup.cardsOf(user), lookup.petsOf(user)]);
  return { card, pet };
}

/** true solo si la unidad indicada pertenece al usuario de la sesión. El id enviado por el navegador no basta. */
export async function verifyOwnership(lookup: OwnershipLookup, user: SessionUser, kind: ReplacementKind, unitId: unknown): Promise<boolean> {
  if (typeof unitId !== "string" || !/^[a-z0-9]{10,40}$/i.test(unitId)) return false;
  const units = kind === "card" ? await lookup.cardsOf(user) : await lookup.petsOf(user);
  return units.some(u => u.id === unitId);
}
