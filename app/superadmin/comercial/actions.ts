"use server";
// B2 · Acciones de SUPERADMIN sobre solicitudes comerciales. Autorización en servidor en cada acción; el historial y la
// auditoría (AdminAuditLog) se escriben en la misma transacción que el cambio.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSuperAdmin } from "../../../lib/permissions";
import { prismaCommercialRequestStore as store } from "../../../lib/commercial-requests/prisma-store";
import { addInternalNote, assignRequest, changeRequestStatus } from "../../../lib/commercial-requests/service";
import { REQUEST_STATUSES, type RequestStatus } from "../../../lib/commercial-requests/rules";
import { executeCommercialRetention, isAnonymized, recordCommercialActivity, setRetentionHold } from "../../../lib/commercial-requests/retention-store";

const str = (f: FormData, k: string) => { const v = f.get(k); return typeof v === "string" ? v : ""; };

async function run(id: string, op: (actorId: string) => Promise<void>) {
  const actor = await requireSuperAdmin();
  if (!/^[a-z0-9]{10,40}$/i.test(id)) throw new Error("Solicitud no válida.");
  let error = "";
  try {
    if (await isAnonymized(id)) throw new Error("La solicitud fue anonimizada y no admite cambios.");
    await op(actor.id);
  } catch (e) { error = e instanceof Error ? e.message : "No se pudo guardar."; }
  revalidatePath("/superadmin/comercial/solicitudes");
  redirect(`/superadmin/comercial/solicitudes/${id}${error ? `?error=${encodeURIComponent(error.slice(0, 160))}` : "?ok=1"}`);
}

export async function updateRequestStatusAction(form: FormData) {
  const id = str(form, "id"); const to = str(form, "status");
  await run(id, async actor => {
    if (!(REQUEST_STATUSES as readonly string[]).includes(to)) throw new Error("Estado no válido.");
    await changeRequestStatus(store, actor, id, to as RequestStatus, str(form, "note"));
  });
}

export async function assignRequestAction(form: FormData) {
  const id = str(form, "id"); const assignee = str(form, "assignee");
  await run(id, actor => assignRequest(store, actor, id, assignee || null));
}

export async function addRequestNoteAction(form: FormData) {
  const id = str(form, "id");
  await run(id, actor => addInternalNote(store, actor, id, str(form, "note")));
}

// B2.2 · Conservación: gestiones comerciales, excepciones y ejecución de la rutina (deshabilitada por defecto).
export async function recordCommercialActivityAction(form: FormData) {
  const id = str(form, "id");
  await run(id, actor => recordCommercialActivity(actor, id, str(form, "justification")));
}

export async function setRetentionHoldAction(form: FormData) {
  const id = str(form, "id");
  await run(id, actor => setRetentionHold(actor, id, str(form, "release") === "1" ? null : str(form, "reason")));
}

export async function executeRetentionAction(form: FormData) {
  const actor = await requireSuperAdmin();
  let q = "";
  try {
    const r = await executeCommercialRetention({ actorUserId: actor.id, confirm: str(form, "confirm") });
    q = `done=${r.anonymized}`;
  } catch (e) { q = `error=${encodeURIComponent((e instanceof Error ? e.message : "No se pudo ejecutar.").slice(0, 160))}`; }
  revalidatePath("/superadmin/comercial/solicitudes");
  redirect(`/superadmin/comercial/conservacion?${q}`);
}
