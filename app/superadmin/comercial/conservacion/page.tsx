// B2.2 · SUPERADMIN › Comercial › Conservación: simulación (solo lectura) y ejecución de la anonimización (deshabilitada por defecto).
import Link from "next/link";
import { notFound } from "next/navigation";
import { commercialRequestsApiEnabled } from "../../../../content/legal/commercial-requests";
import { requireSuperadminPage } from "../../access";
import { planCommercialRetention, retentionExecutionEnabled } from "../../../../lib/commercial-requests/retention-store";
import { RETENTION_CONFIRM_TEXT, RETENTION_MONTHS } from "../../../../lib/commercial-requests/retention";
import { STATUS_LABELS } from "../../../../lib/commercial-requests/rules";
import { executeRetentionAction } from "../actions";

export const dynamic = "force-dynamic";
const fmt = new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeZone: "America/Santiago" });

export default async function ConservacionPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  await requireSuperadminPage();
  if (!commercialRequestsApiEnabled()) notFound(); // B2 deshabilitado: sin acceso a sus tablas
  const [plan, sp] = await Promise.all([planCommercialRetention(), searchParams]);
  const enabled = retentionExecutionEnabled();
  const box = "rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3";
  const cards = [["Registradas", plan.counts.total], ["Dentro del plazo", plan.counts.retained], ["Vencidas", plan.counts.expired], ["Ganadas (fuera de la regla)", plan.counts.won], ["Con excepción", plan.counts.hold], ["Anonimizadas", plan.counts.anonymized]] as const;
  return (
    <div className="space-y-6">
      <Link href="/superadmin/comercial/solicitudes" className="text-sm text-blue-600">← Solicitudes</Link>
      <div>
        <p className="text-xs font-bold uppercase tracking-widest text-slate-400">Comercial</p>
        <h1 className="text-2xl font-black">Conservación de datos</h1>
        <p className="text-sm text-slate-500">Solicitudes sin contratación: {RETENTION_MONTHS} meses calendario desde la última gestión comercial efectiva. Al vencer se anonimizan los datos personales; quedan solo línea, producto, estado y fechas. Archivar no elimina datos.</p>
      </div>
      {sp.error && <p role="alert" className="rounded-xl bg-red-50 text-red-800 p-3 text-sm">{sp.error}</p>}
      {sp.done && <p role="status" className="rounded-xl bg-green-50 text-green-800 p-3 text-sm">Rutina ejecutada. Solicitudes anonimizadas: {Number(sp.done) || 0}.</p>}
      <ul className="grid grid-cols-2 md:grid-cols-6 gap-3">
        {cards.map(([t, n]) => <li key={t} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4"><p className="text-xs text-slate-500">{t}</p><p className="text-2xl font-black">{n}</p></li>)}
      </ul>
      <section className={box}>
        <h2 className="font-black">Simulación de conservación · vencidas al {fmt.format(plan.evaluatedAt)}</h2>
        <p className="text-sm text-slate-500">Simulación de solo lectura: muestra qué se anonimizaría hoy, sin modificar ningún registro.</p>
        {plan.expired.length ? (
          <ul className="text-sm space-y-1">{plan.expired.slice(0, 50).map(r => (
            <li key={r.id}><Link className="font-mono text-blue-600" href={`/superadmin/comercial/solicitudes/${r.id}`}>{r.folio}</Link> · {STATUS_LABELS[r.status]} · última gestión {fmt.format(r.lastActivity)}</li>
          ))}</ul>
        ) : <p className="text-sm">No hay solicitudes vencidas.</p>}
      </section>
      <section className={box}>
        <h2 className="font-black">Ejecución</h2>
        {enabled ? (
          <form action={executeRetentionAction} className="space-y-3">
            <p className="text-sm">Anonimiza de forma irreversible las solicitudes vencidas. No alcanza respaldos, registros de proveedores ni conversaciones de WhatsApp.</p>
            <input name="confirm" required autoComplete="off" placeholder={`Escribe ${RETENTION_CONFIRM_TEXT}`} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-3 py-2 text-sm" />
            <button className="rounded-xl bg-red-600 text-white px-4 py-2 text-sm font-bold">Anonimizar vencidas</button>
          </form>
        ) : <p className="text-sm text-slate-500">Deshabilitada en este entorno. Solo se habilita con autorización expresa (COMMERCIAL_RETENTION_EXECUTE_ENABLED=1).</p>}
      </section>
    </div>
  );
}
