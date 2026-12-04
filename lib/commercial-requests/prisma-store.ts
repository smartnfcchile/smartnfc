// B2 · Implementación Prisma del almacenamiento de solicitudes comerciales y consultas de SUPERADMIN.
// Solo se usa en servidor (API pública de registro y páginas/acciones de SUPERADMIN). Auditoría: AdminAuditLog existente,
// con metadatos mínimos (folio y estados), sin datos personales. Solo lo importan la API de registro y SUPERADMIN
// (verificado por scripts/tests/commercial-requests.test.ts).
import { Prisma, type CommercialRequestStatus } from "@prisma/client";
import { prisma } from "../prisma";
import { OPEN_STATUSES, type CommercialLine, type RequestStatus } from "./rules";
import { FolioTakenError, StaleStatusError, type CommercialRequestStore, type StoredRequest } from "./service";

const uniqueTarget = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002" ? String((e.meta?.target as string[] | string | undefined) ?? "") : null;
const audit = (tx: Prisma.TransactionClient, actorUserId: string, action: string, id: string, metadata: Record<string, unknown>) =>
  tx.adminAuditLog.create({ data: { actorUserId, action, entityType: "CommercialRequest", entityId: id, metadata: JSON.stringify(metadata) } });

export const prismaCommercialRequestStore: CommercialRequestStore = {
  findByIdempotencyKey: key => prisma.commercialRequest.findUnique({ where: { idempotencyKey: key }, select: { folio: true } }),
  findRecentByFingerprint: (fingerprint, since) => prisma.commercialRequest.findFirst({ where: { fingerprint, createdAt: { gte: since } }, select: { folio: true }, orderBy: { createdAt: "desc" } }),
  async insert(d, dedupSince) {
    try {
      return await prisma.$transaction(async tx => {
        // Serializa envíos con la misma huella (misma clave de bloqueo de 64 bits derivada del hash SHA-256).
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${BigInt.asIntN(64, BigInt("0x" + d.fingerprint.slice(0, 16)))})`;
        const prior = await tx.commercialRequest.findFirst({
          where: { OR: [{ idempotencyKey: d.idempotencyKey }, { fingerprint: d.fingerprint, createdAt: { gte: dedupSince } }] },
          select: { folio: true }, orderBy: { createdAt: "asc" },
        });
        if (prior) return { folio: prior.folio, duplicate: true };
        const row = await tx.commercialRequest.create({
          data: {
          folio: d.folio, idempotencyKey: d.idempotencyKey, fingerprint: d.fingerprint, line: d.line, type: d.type, product: d.product,
          contactName: d.contactName, organization: d.organization, email: d.email, phone: d.phone, location: d.location, quantity: d.quantity,
          answers: d.answers as Prisma.InputJsonValue, origin: d.origin, status: "NEW", consentVersion: d.consentVersion, consentAt: d.consentAt,
          events: { create: { kind: "CREATED", toStatus: "NEW" } },
          },
          select: { folio: true },
        });
        return { folio: row.folio, duplicate: false };
      });
    } catch (e) {
      if (uniqueTarget(e)?.includes("folio")) throw new FolioTakenError();
      throw e;
    }
  },
  async get(id) {
    const r = await prisma.commercialRequest.findUnique({ where: { id } });
    return r ? ({ ...r, answers: (r.answers ?? {}) as StoredRequest["answers"], origin: r.origin as StoredRequest["origin"] } as StoredRequest) : null;
  },
  async changeStatus(id, from, to, actorUserId, note) {
    await prisma.$transaction(async tx => {
      // B2.3: un cambio de estado por sí solo no amplía el plazo de conservación (solo la gestión comercial registrada).
      const { count } = await tx.commercialRequest.updateMany({ where: { id, status: from, anonymizedAt: null }, data: { status: to } });
      if (count !== 1) throw new StaleStatusError("La solicitud cambió mientras la editabas. Recarga e intenta de nuevo.");
      const r = await tx.commercialRequestEvent.create({ data: { requestId: id, kind: "STATUS_CHANGE", fromStatus: from, toStatus: to, actorUserId, note }, select: { request: { select: { folio: true } } } });
      await audit(tx, actorUserId, "COMMERCIAL_REQUEST_STATUS", id, { folio: r.request.folio, from, to });
    });
  },
  async assign(id, assigneeId, actorUserId) {
    await prisma.$transaction(async tx => {
      const r = await tx.commercialRequest.update({ where: { id }, data: { assignedToUserId: assigneeId }, select: { folio: true } });
      await tx.commercialRequestEvent.create({ data: { requestId: id, kind: "ASSIGNMENT", actorUserId, note: assigneeId } });
      await audit(tx, actorUserId, "COMMERCIAL_REQUEST_ASSIGN", id, { folio: r.folio, assigneeId });
    });
  },
  async addNote(id, actorUserId, note) {
    await prisma.$transaction(async tx => {
      await tx.commercialRequestEvent.create({ data: { requestId: id, kind: "NOTE", actorUserId, note } });
      await audit(tx, actorUserId, "COMMERCIAL_REQUEST_NOTE", id, {});
    });
  },
  async isAuthorizedAssignee(userId) {
    const u = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, isActive: true, status: true } });
    return !!u && u.role === "SUPERADMIN" && u.isActive && u.status === "ACTIVE";
  },
};

// ---------- Consultas de SUPERADMIN (lectura) ----------
export type RequestFilters = { q?: string; line?: CommercialLine; status?: RequestStatus; from?: Date; to?: Date };

export function buildRequestWhere(f: RequestFilters): Prisma.CommercialRequestWhereInput {
  const q = f.q?.trim().slice(0, 80);
  return {
    ...(f.line ? { line: f.line } : {}),
    ...(f.status ? { status: f.status } : {}),
    ...(f.from || f.to ? { createdAt: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
    ...(q ? { OR: [
      { folio: { contains: q, mode: "insensitive" } }, { contactName: { contains: q, mode: "insensitive" } },
      { organization: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } },
    ] } : {}),
  };
}

export async function listCommercialRequests(f: RequestFilters, take = 50) {
  return prisma.commercialRequest.findMany({
    where: buildRequestWhere(f), orderBy: { createdAt: "desc" }, take,
    select: { id: true, folio: true, createdAt: true, line: true, type: true, product: true, contactName: true, organization: true, email: true, status: true, assignedToUserId: true },
  });
}

export async function commercialRequestKpis() {
  const rows = await prisma.commercialRequest.groupBy({ by: ["status"], _count: { _all: true } });
  const n = (s: CommercialRequestStatus) => rows.find(r => r.status === s)?._count._all ?? 0;
  return {
    nuevas: n("NEW"),
    abiertas: OPEN_STATUSES.reduce((a, s) => a + n(s as CommercialRequestStatus), 0),
    cotizacionesEnviadas: n("QUOTE_SENT"), ganadas: n("WON"), perdidas: n("LOST"),
  };
}

export async function getCommercialRequestDetail(id: string) {
  return prisma.commercialRequest.findUnique({ where: { id }, include: { events: { orderBy: { createdAt: "asc" } } } });
}

export async function listAssignableUsers() {
  return prisma.user.findMany({ where: { role: "SUPERADMIN", isActive: true, status: "ACTIVE" }, select: { id: true, name: true, email: true }, orderBy: { email: "asc" } });
}
