import type { Metadata } from "next";
import Image from "next/image";
import { headers } from "next/headers";
import { clientIp, resolvePublicPet } from "../../../lib/pet/public";
import PublicPetClient from "./PublicPetClient";
import { requirePetPage } from "../../../lib/pet/flags";
import { contactLinksLive } from "../../../lib/pet/contact-links";

// Pública y sin sesión. Siempre dinámica (lee cabeceras) y nunca indexable; las cabeceras
// no-store, no-referrer y X-Robots-Tag se fijan en next.config.ts para /pet/*.
export const metadata: Metadata = { title: "SmartNFC Pet", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function PublicPetPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ s?: string }> }) {
  await requirePetPage();
  const [{ code }, { s }] = await Promise.all([params, searchParams]);
  const result = await resolvePublicPet(code, clientIp(await headers()));
  if (result.state !== "active") return <InactiveTag />;
  return <PublicPetClient code={result.code} source={s === "qr" || s === "nfc" ? s : null} pet={result.pet} simulate={!contactLinksLive()} />;
}

// Estado neutral único: no revela si el código existe, ni el motivo, ni datos del tutor.
function InactiveTag() {
  return <main className="grid min-h-screen place-items-center bg-[#f6f3ee] px-4 text-[#1c1917]">
    <section className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-sm">
      <div className="mx-auto flex w-fit items-center gap-2 rounded-full bg-stone-100 py-1.5 pl-1.5 pr-3 text-xs font-bold">
        <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="rounded-full" />
        SmartNFC <span className="text-amber-700">Pet</span>
      </div>
      <h1 className="mt-5 text-2xl font-extrabold">Chapita sin ficha activa</h1>
      <p className="mt-2 leading-relaxed text-stone-600">Esta chapita no tiene una ficha disponible en este momento.</p>
      <p className="mt-4 text-sm text-stone-500">Si encontraste una mascota, puedes acudir a una veterinaria cercana para revisar si tiene microchip.</p>
    </section>
  </main>;
}
