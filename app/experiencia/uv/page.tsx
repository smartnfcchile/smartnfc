import type { Metadata } from "next";
import BackToExperience, { DemoNote } from "../../../components/experience/BackToExperience";
import CampaignLandingContent from "../../../components/soluciones/CampaignLandingContent";
import type { CampaignBlock } from "../../../lib/soluciones/campaign-content";
import type { DmcStation } from "../../../lib/soluciones/dmc-uv";
import { readDmcUv } from "../../../lib/soluciones/dmc-uv-store";
import { uvDemo, uvImage } from "../../../lib/soluciones/uv-demo";
import { keychainId, type SearchParams } from "../../../lib/experience/navigation";

// Campaña UV demostrativa con identidad SmartNFC (motor CampaignLandingContent, UV 3.0).
// Datos reales: si existe la instantánea oficial de la DMC (cron existente, SMARTNFC_DMC_UV=1) se muestra el bloque
// UV 3.0 con estaciones reales en modo manual. Si no, se mantiene el enlace al pronóstico oficial: nunca datos inventados.
// Solo lectura: no consume la API de pronóstico ni registra uso en el motor UV.
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Índice UV · SmartNFC Experience", robots: { index: false, follow: false } };

async function stations(): Promise<DmcStation[]> {
  try { return await readDmcUv(); } catch { return []; }
}

export default async function UvExperience({ searchParams }: { searchParams: SearchParams }) {
  const k = keychainId((await searchParams).k);
  const dmc = await stations();
  const blocks: CampaignBlock[] = dmc.length
    ? [uvDemo.blocks[0], { id: "dmc", hidden: false, type: "uv-dmc", mode: "manual", timezone: "America/Santiago" }, ...uvDemo.blocks.slice(1)]
    : [...uvDemo.blocks];
  return (
    <main className="min-h-screen bg-slate-100 px-2 pb-3 pt-16 sm:px-6 sm:pb-8">
      <BackToExperience k={k} />
      <div className="mx-auto max-w-3xl">
        <CampaignLandingContent design={uvDemo.design} blocks={blocks} dmcStations={dmc}
          demoMedia={{ [uvImage]: "/images/campaigns/uv-aquaculture.webp" }} />
      </div>
      <DemoNote>
        Campaña demostrativa de SmartNFC. {dmc.length ? "Índice UV con datos oficiales de la Dirección Meteorológica de Chile." : "Consulta el índice UV oficial en el enlace de la Dirección Meteorológica de Chile."}
      </DemoNote>
    </main>
  );
}
