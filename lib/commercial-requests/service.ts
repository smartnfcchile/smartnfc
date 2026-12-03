// B2 · Casos de uso de solicitudes comerciales. El almacenamiento se inyecta (Prisma en producción, memoria en pruebas).
// Reglas: el folio solo se entrega después de guardar; envíos repetidos devuelven el mismo folio; toda operación
// administrativa exige un SUPERADMIN verificado por quien llama y deja historial (fecha y responsable).
import {
  DEDUP_WINDOW_MS, LIMITS, canTransition, generateFolio, requestFingerprint,
  type CommercialRequestInput, type RequestStatus,
} from "./rules";

export type StoredRequest = CommercialRequestInput & {
  id: string; folio: string; fingerprint: string; status: RequestStatus; assignedToUserId: string | null;
  consentAt: Date; createdAt: Date; updatedAt: Date;
};
export type RequestEvent = { id: string; requestId: string; kind: EventKind; fromStatus: RequestStatus | null; toStatus: RequestStatus | null; actorUserId: string | null; note: string | null; createdAt: Date };
export type EventKind = "CREATED" | "STATUS_CHANGE" | "ASSIGNMENT" | "NOTE";

export class FolioTakenError extends Error {}
export class StaleStatusError extends Error {}

export interface CommercialRequestStore {
  findByIdempotencyKey(key: string): Promise<{ folio: string } | null>;
  findRecentByFingerprint(fingerprint: string, since: Date): Promise<{ folio: string } | null>;
  /**
   * Inserta la solicitud y su evento CREATED de forma atómica, volviendo a comprobar la clave de idempotencia y la huella
   * (desde `dedupSince`) bajo un bloqueo por huella: dos envíos simultáneos con el mismo contenido nunca crean dos filas.
   * Lanza FolioTakenError si el folio ya existe.
   */
  insert(data: Omit<StoredRequest, "id" | "createdAt" | "updatedAt">, dedupSince: Date): Promise<{ folio: string; duplicate: boolean }>;
  get(id: string): Promise<StoredRequest | null>;
  /** Cambia el estado solo si sigue siendo `from` (evita pisar un cambio concurrente) y registra el evento. */
  changeStatus(id: string, from: RequestStatus, to: RequestStatus, actorUserId: string, note: string | null): Promise<void>;
  assign(id: string, assigneeId: string | null, actorUserId: string): Promise<void>;
  addNote(id: string, actorUserId: string, note: string): Promise<void>;
  isAuthorizedAssignee(userId: string): Promise<boolean>;
}

export type CreateResult = { folio: string; duplicate: boolean };

export async function createCommercialRequest(store: CommercialRequestStore, input: CommercialRequestInput, now = new Date()): Promise<CreateResult> {
  const sameSubmit = await store.findByIdempotencyKey(input.idempotencyKey);
  if (sameSubmit) return { folio: sameSubmit.folio, duplicate: true };
  const fingerprint = requestFingerprint(input);
  const since = new Date(now.getTime() - DEDUP_WINDOW_MS);
  const recent = await store.findRecentByFingerprint(fingerprint, since);
  if (recent) return { folio: recent.folio, duplicate: true };
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      return await store.insert({ ...input, folio: generateFolio(input.line, now), fingerprint, status: "NEW", assignedToUserId: null, consentAt: now }, since);
    } catch (e) {
      if (!(e instanceof FolioTakenError)) {
        // Carrera con el mismo envío (doble clic simultáneo): el otro insert ganó con la misma clave.
        const raced = await store.findByIdempotencyKey(input.idempotencyKey);
        if (raced) return { folio: raced.folio, duplicate: true };
        throw e;
      }
    }
  }
  throw new Error("No se pudo asignar un folio único.");
}

const cleanNote = (note: string | null | undefined) => {
  const s = (note ?? "").replace(/\r\n/g, "\n").trim();
  if (s.length > LIMITS.note) throw new RangeError("Observación demasiado extensa.");
  return s || null;
};

export async function changeRequestStatus(store: CommercialRequestStore, actorUserId: string, id: string, to: RequestStatus, note?: string | null) {
  const current = await store.get(id);
  if (!current) throw new Error("Solicitud inexistente.");
  if (!canTransition(current.status, to)) throw new Error("Cambio de estado no permitido.");
  await store.changeStatus(id, current.status, to, actorUserId, cleanNote(note));
}

export async function assignRequest(store: CommercialRequestStore, actorUserId: string, id: string, assigneeId: string | null) {
  if (!(await store.get(id))) throw new Error("Solicitud inexistente.");
  if (assigneeId !== null && !(await store.isAuthorizedAssignee(assigneeId))) throw new Error("Responsable no autorizado.");
  await store.assign(id, assigneeId, actorUserId);
}

export async function addInternalNote(store: CommercialRequestStore, actorUserId: string, id: string, note: string) {
  const text = cleanNote(note);
  if (!text) throw new Error("Escribe una observación.");
  if (!(await store.get(id))) throw new Error("Solicitud inexistente.");
  await store.addNote(id, actorUserId, text);
}
