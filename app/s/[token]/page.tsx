import { readDmcUv, readDmcUvForecast } from "../../../lib/soluciones/dmc-uv-store";
import { cermaqEnabled, isCermaqCampaign, isCermaqPreview } from "../../../lib/soluciones/uv-cermaq-config";
import { getCermaqSession } from "../../../lib/soluciones/uv-cermaq-session";
import { openCermaqSession } from "./cermaq-session";
import { historicalCompanyId, historicalLabel, historicalPreviewEnabled, isUvPreview, livePilotEnabled, livePilotLabel } from "../../../lib/soluciones/uv-preview-history";
import CampaignLandingContent from "../../../components/soluciones/CampaignLandingContent";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { resolvePublicSolutionTag } from "../../../lib/soluciones/public-record";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Ficha inteligente | SmartNFC",
  robots: { index: false, follow: false, noarchive: true, nosnippet: true }
};

export default async function PublicSolutionPage({ params, searchParams }: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ access?: string }>
}) {
  const { token } = await params;
  const record = await resolvePublicSolutionTag(token);
  if (!record) notFound();
  if (record.kind === "campaign") redirect(record.destination);
  if (record.kind === "campaignLanding") {
    const historical = historicalPreviewEnabled() && record.companyId === historicalCompanyId;
    const livePilot = livePilotEnabled() && record.companyId === historicalCompanyId;
    const commercial = cermaqEnabled() && isCermaqCampaign(record);
    const session = commercial ? await getCermaqSession() : null;
    const denied = commercial && !session && (await searchParams).access === "denied";
    const uvEnabled = isCermaqPreview() ? commercial && !!session : isUvPreview() ? historical || livePilot : process.env.SMARTNFC_MET_UV_ENABLED === "1";
    const hasDmc = record.blocks.some(block => block.type === "uv-dmc" && !block.hidden);
    const [dmcStations, dmcForecast] = hasDmc ? await Promise.all([readDmcUv(), readDmcUvForecast()]) : [[], null];
    return <main className="min-h-screen bg-slate-50 p-4 sm:p-8">
    <div className="mx-auto max-w-xl">{(historical || livePilot || commercial) && <p className="mb-3 rounded bg-amber-100 p-3 font-semibold text-amber-950">{livePilot || commercial ? livePilotLabel : historicalLabel}</p>}{commercial && !session && <form action={openCermaqSession.bind(null, token)} className="mb-3 rounded p-3">
      <label htmlFor="cermaq-code">Código de acceso al pronóstico Cermaq</label>
      <input id="cermaq-code" name="code" type="password" maxLength={128} required className="mx-2 rounded border px-2 py-1" />
      <button type="submit">Activar pronóstico</button>
      {denied && <p role="status">Acceso no disponible. Verifica el código o inténtalo más tarde.</p>}
    </form>}<CampaignLandingContent design={record.design} blocks={record.blocks} dmcStations={dmcStations} dmcForecast={dmcForecast} uvToken={uvEnabled ? token : undefined} /></div>
  </main>;
  }
  return <main className="min-h-screen bg-slate-50 dark:bg-slate-950 p-4 sm:p-8">
    <article className="mx-auto max-w-xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden">
      <header className="bg-blue-700 text-white p-6 space-y-2">
        <p className="uppercase tracking-widest text-xs text-blue-100">SmartNFC · Ficha inteligente</p>
        <h1 className="text-2xl font-black">{record.template}</h1>
        <p className="text-blue-100">{record.organization} · {record.project}</p>
      </header>
      <dl className="p-6 divide-y divide-slate-100 dark:divide-slate-800">
        <div className="py-3"><dt className="text-xs text-slate-500">Código de registro</dt><dd className="font-semibold">{record.code}</dd></div>
        {record.fields.map(f => <div key={f.key} className="py-3">
          <dt className="text-xs text-slate-500 dark:text-slate-400">{f.label}</dt>
          <dd className="break-words font-medium text-slate-900 dark:text-white">
            {typeof f.value === "boolean" ? (f.value ? "Sí" : "No") : String(f.value)}
          </dd>
        </div>)}
      </dl>
      <footer className="p-5 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500">
        Esta ficha es informativa y no reemplaza inspecciones, certificaciones ni procedimientos de seguridad.
      </footer>
    </article>
  </main>;
}
