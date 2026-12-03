import type { Metadata } from "next";
import Link from "next/link";
import { requireSuperadminPage } from "../../access";
import { requirePetPage } from "../../../../lib/pet/flags";
import { PREVIEW_OUTBOX_TTL_MIN, listPreviewOutbox, previewOutboxReady } from "../../../../lib/email/preview-outbox";
import OutboxActions from "./OutboxActions";

// Buzón simulado del Preview de laboratorio (etapa 9.2). Solo SUPERADMIN. Los mensajes pueden contener enlaces con
// token: se muestran aislados (iframe sin scripts), sin caché ni indexación, y vencen a los 60 minutos.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Buzón simulado | SmartNFC Pet", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PreviewOutboxPage() {
  await requirePetPage();
  await requireSuperadminPage();
  const ready = await previewOutboxReady();
  const messages = ready.ok ? await listPreviewOutbox() : [];
  return <main className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="text-xl font-black text-slate-900 dark:text-white">Buzón simulado · Preview de laboratorio</h1>
        <p className="text-xs font-semibold text-slate-500">Ningún correo se envía. Solo destinatarios ficticios <b>.test</b>; los mensajes vencen a los {PREVIEW_OUTBOX_TTL_MIN} minutos.</p>
      </div>
      <Link href="/superadmin/mascotas" className="text-xs font-bold text-blue-600 hover:underline">Volver a SmartNFC Pet</Link>
    </div>
    {!ready.ok ? <p role="status" className="rounded-xl bg-amber-50 p-4 text-sm font-semibold text-amber-900">El buzón simulado solo está disponible en el Preview de laboratorio con la base Pet verificada.</p>
      : <>
        <OutboxActions />
        {messages.length === 0 ? <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No hay mensajes vigentes.</p>
          : messages.map(m => <article key={m.id} className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-white/10 dark:bg-slate-900">
            <header className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span className="font-bold text-slate-900 dark:text-white">{m.subject}</span>
              <span className="text-xs text-slate-500">Para {m.recipient} · {m.createdAt.toLocaleString("es-CL", { timeZone: "America/Santiago" })}</span>
            </header>
            <iframe title={`Mensaje para ${m.recipient}`} srcDoc={m.html} sandbox="allow-popups allow-popups-to-escape-sandbox" referrerPolicy="no-referrer" className="h-[480px] w-full rounded-xl border border-slate-100 bg-white" />
            <OutboxActions messageId={m.id} />
          </article>)}
      </>}
  </main>;
}
