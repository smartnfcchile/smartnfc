// B2 · Detalle de una solicitud comercial: datos, respuestas del cotizador, estado, responsable, observaciones e historial.
import Link from "next/link";
import { notFound } from "next/navigation";
import { commercialRequestsApiEnabled } from "../../../../../content/legal/commercial-requests";
import { requireSuperadminPage } from "../../../access";
import { getCommercialRequestDetail, listAssignableUsers } from "../../../../../lib/commercial-requests/prisma-store";
import { LINE_LABELS, REQUEST_STATUSES, STATUS_LABELS, TYPE_LABELS, canTransition } from "../../../../../lib/commercial-requests/rules";
import { isFictitious, mailHref, productLabel, whatsappHref } from "../../../../../lib/commercial-requests/presentation";
import { FictitiousBadge, Folio, StatusBadge } from "../../ui";
import { retentionExpiry, lastCommercialActivity } from "../../../../../lib/commercial-requests/retention";
import { addRequestNoteAction, assignRequestAction, recordCommercialActivityAction, setRetentionHoldAction, updateRequestStatusAction } from "../../actions";

export const dynamic = "force-dynamic";
const fmt = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Santiago" });
const KIND: Record<string, string> = { CREATED: "Solicitud registrada", STATUS_CHANGE: "Cambio de estado", ASSIGNMENT: "Asignación", NOTE: "Observación interna",
  COMMERCIAL_ACTIVITY: "Gestión comercial", RETENTION_HOLD: "Excepción de conservación", RETENTION_RELEASE: "Excepción levantada", ANONYMIZED: "Datos personales anonimizados" };

export default async function SolicitudDetailPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }> }) {
  await requireSuperadminPage();
  if (!commercialRequestsApiEnabled()) notFound(); // B2 deshabilitado: sin acceso a sus tablas
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [r, users] = await Promise.all([getCommercialRequestDetail(id), listAssignableUsers()]);
  if (!r) notFound();
  const who = (uid: string | null) => (uid ? users.find(u => u.id === uid)?.email ?? "Usuario no disponible" : "Sistema");
  const fictitious = isFictitious(r);
  const wa = whatsappHref(r.phone, r.folio), mail = mailHref(r.email, r.folio);
  const answers = Object.entries((r.answers ?? {}) as Record<string, unknown>);
  const box = "rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3";
  const input = "rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm w-full";
  const btn = "rounded-xl bg-blue-600 text-white px-4 py-2 text-sm font-bold";
  const rows: [string, string | number | null][] = [
    ["Línea", LINE_LABELS[r.line]], ["Tipo", TYPE_LABELS[r.type]], ["Producto o solución", productLabel(r.product)], ["Cantidad", r.quantity],
    ["Contacto", r.contactName], ["Organización", r.organization], ["Correo", r.email], ["Teléfono", r.phone], ["Ciudad o región", r.location],
    ["Origen", r.origin], ["Consentimiento", `${r.consentVersion} · ${fmt.format(r.consentAt)}`], ["Creada", fmt.format(r.createdAt)], ["Actualizada", fmt.format(r.updatedAt)],
  ];
  return (
    <div className="space-y-6">
      <Link href="/superadmin/comercial/solicitudes" className="text-sm text-blue-600">← Solicitudes</Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-black"><span className="sr-only">Solicitud </span><Folio folio={r.folio} large /></h1>
        <StatusBadge status={r.status} />
        {fictitious && <FictitiousBadge />}
      </div>
      <p className="text-sm"><span className="text-slate-500">Responsable comercial: </span><b>{r.assignedToUserId ? who(r.assignedToUserId) : "Sin responsable asignado"}</b></p>
      {!r.anonymizedAt && <section className={box}><h2 className="font-black">Contacto manual</h2>
        <p className="text-xs text-slate-500">Abre WhatsApp o tu correo con un borrador; nada se envía automáticamente. Registra luego la gestión en «Conservación».</p>
        <div className="flex flex-wrap gap-2">
          {([["WhatsApp", wa, r.phone ? "Teléfono no válido" : "Sin teléfono"], ["Correo electrónico", mail, r.email ? "Correo no válido" : "Sin correo"]] as const).map(([label, href, missing]) =>
            href && !fictitious
              ? <a key={label} href={href} target="_blank" rel="noopener noreferrer" className={btn}>{label}</a>
              : <span key={label} aria-disabled="true" className="rounded-xl border border-slate-200 dark:border-slate-800 px-4 py-2 text-sm text-slate-400">{label} · {fictitious && href ? "deshabilitado: dato ficticio" : missing}</span>)}
        </div>
      </section>}
      {sp.error && <p role="alert" className="rounded-xl bg-red-50 text-red-800 p-3 text-sm">{sp.error}</p>}
      {sp.ok && <p role="status" className="rounded-xl bg-green-50 text-green-800 p-3 text-sm">Cambios guardados.</p>}
      <div className="grid lg:grid-cols-2 gap-4">
        <section className={box}><h2 className="font-black">Datos</h2>
          <dl className="grid grid-cols-3 gap-2 text-sm">{rows.filter(([, v]) => v !== null && v !== "").map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="col-span-2 break-words">{String(v)}</dd></div>)}</dl>
        </section>
        <section className={box}><h2 className="font-black">Requerimientos</h2>
          {answers.length ? <dl className="grid grid-cols-3 gap-2 text-sm">{answers.map(([k, v]) => <div key={k} className="contents"><dt className="text-slate-500">{k}</dt><dd className="col-span-2 break-words">{Array.isArray(v) ? v.join(", ") : String(v)}</dd></div>)}</dl> : <p className="text-sm text-slate-500">Sin respuestas.</p>}
        </section>
      </div>
      <section className={box}><h2 className="font-black">Conservación</h2>
        {r.anonymizedAt ? <p className="text-sm">Datos personales anonimizados el {fmt.format(r.anonymizedAt)}. La solicitud no admite cambios.</p> : <>
          <p className="text-sm">Última gestión comercial: {fmt.format(lastCommercialActivity(r))} · {r.status === "WON" ? "Ganada: se conserva según obligaciones legales, tributarias y contractuales." : r.retentionHoldReason ? `Excepción vigente: ${r.retentionHoldReason}` : `Se anonimiza desde el ${fmt.format(retentionExpiry(r))} si no hay nuevas gestiones.`}</p>
          <div className="grid lg:grid-cols-2 gap-4">
            <form action={recordCommercialActivityAction} className="space-y-2">
              <input type="hidden" name="id" value={r.id} />
              <textarea name="justification" required minLength={10} maxLength={2000} rows={2} className={input} placeholder="Gestión realizada con el cliente (amplía el plazo)" />
              <button className={btn}>Registrar gestión comercial</button>
            </form>
            <form action={setRetentionHoldAction} className="space-y-2">
              <input type="hidden" name="id" value={r.id} />
              {r.retentionHoldReason ? <><input type="hidden" name="release" value="1" /><button className={btn}>Levantar excepción</button></> : <>
                <textarea name="reason" required minLength={10} maxLength={2000} rows={2} className={input} placeholder="Motivo: obligación legal o controversia" />
                <button className={btn}>Aplicar excepción de conservación</button></>}
            </form>
          </div></>}
      </section>
      {!r.anonymizedAt && <div className="grid lg:grid-cols-3 gap-4">
        <form action={updateRequestStatusAction} className={box}><h2 className="font-black">Cambiar estado</h2>
          <input type="hidden" name="id" value={r.id} />
          <select name="status" className={input} defaultValue="">{<option value="" disabled>Elegir estado</option>}{REQUEST_STATUSES.filter(s => canTransition(r.status, s)).map(s => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}</select>
          <textarea name="note" maxLength={2000} rows={2} placeholder="Comentario (opcional)" className={input} />
          <button className={btn}>Guardar estado</button>
        </form>
        <form action={assignRequestAction} className={box}><h2 className="font-black">Responsable</h2>
          <input type="hidden" name="id" value={r.id} />
          <select name="assignee" defaultValue={r.assignedToUserId ?? ""} className={input}><option value="">Sin asignar</option>{users.map(u => <option key={u.id} value={u.id}>{u.name ? `${u.name} · ` : ""}{u.email}</option>)}</select>
          <button className={btn}>Asignar</button>
        </form>
        <form action={addRequestNoteAction} className={box}><h2 className="font-black">Observación interna</h2>
          <input type="hidden" name="id" value={r.id} />
          <textarea name="note" required maxLength={2000} rows={3} className={input} placeholder="Solo visible para SmartNFC" />
          <button className={btn}>Agregar</button>
        </form>
      </div>}
      <section className={box}><h2 className="font-black">Historial de seguimiento</h2>
        <ol className="space-y-2 text-sm">{r.events.map(e => (
          <li key={e.id} className="border-l-2 border-blue-200 pl-3">
            <p><b>{KIND[e.kind] ?? e.kind}</b>{e.fromStatus || e.toStatus ? ` · ${e.fromStatus ? STATUS_LABELS[e.fromStatus] + " → " : ""}${e.toStatus ? STATUS_LABELS[e.toStatus] : ""}` : ""}{e.kind === "ASSIGNMENT" ? ` · ${e.note ? who(e.note) : "sin asignar"}` : ""}</p>
            <p className="text-xs text-slate-500">{fmt.format(e.createdAt)} · {who(e.actorUserId)}</p>
            {e.note && e.kind !== "ASSIGNMENT" && <p className="whitespace-pre-wrap">{e.note}</p>}
          </li>))}</ol>
      </section>
    </div>
  );
}
