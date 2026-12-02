"use client";

import { useRef, useState } from "react";
import Image from "next/image";
import { Download, PawPrint } from "lucide-react";
import { exportCardPng } from "./card-export";

// Carnet digital SmartNFC Pet: identificación complementaria (no es un documento oficial). Reutiliza la foto, los
// datos de la mascota y el QR ya generado para su chapita (mismo enlace de la ficha pública; no crea enlaces nuevos).
export type PetDigitalCardProps = {
  name: string; species?: string | null; breed?: string | null; age?: string | null;
  photo: string | null; photoAlt: string; code?: string | null; qr?: string | null;
  // Nombre del archivo al descargar; sin él no se muestra el botón.
  downloadName?: string;
};

export default function PetDigitalCard({ name, species, breed, age, photo, photoAlt, code, qr, downloadName }: PetDigitalCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"" | "busy" | "error">("");
  const download = async () => {
    if (!ref.current) return;
    setState("busy");
    try {
      const url = URL.createObjectURL(await exportCardPng(ref.current));
      const a = Object.assign(document.createElement("a"), { href: url, download: downloadName });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState("");
    } catch { setState("error"); }
  };
  const rows = [["Especie", species], ["Raza", breed], ["Edad", age]].filter((r): r is [string, string] => !!r[1]);
  return <figure className="@container w-full">
    <div ref={ref} className="relative aspect-[1.586/1] w-full overflow-hidden rounded-[1.25rem] bg-gradient-to-br from-[#1c1917] via-[#292524] to-[#78350f] text-white shadow-xl ring-1 ring-black/10">
      <PawPrint data-card="paw" aria-hidden className="pointer-events-none absolute -bottom-[12%] -right-[6%] size-[46%] rotate-[-18deg] text-white/[.06]" />
      <div className="absolute inset-x-0 top-0 flex items-center justify-between px-[5%] pt-[4%]">
        <div data-card="brand" className="flex items-center gap-[.4em] text-[clamp(10px,3.6cqw,15px)] font-bold">
          <Image src="/brand/smartnfc-icon.png" alt="" width={22} height={22} className="size-[1.6em] rounded-full bg-white" data-card="logo" />
          <span data-card-text>SmartNFC</span> <span data-card-text className="text-amber-400">Pet</span>
        </div>
        <span data-card="badge" className="rounded-full bg-amber-500/20 px-[.7em] py-[.25em] text-[clamp(7px,2.4cqw,11px)] font-bold uppercase tracking-[.12em] text-amber-300 ring-1 ring-amber-400/30">Carnet digital</span>
      </div>

      <div className="absolute inset-x-[5%] bottom-[15%] top-[21%] flex gap-[4%]">
        <div data-card="photo" className="relative aspect-[4/5] h-full max-w-[30%] shrink-0 overflow-hidden rounded-[.9rem] bg-amber-200 ring-2 ring-white/80">
          {photo
            ? <Image src={photo} alt={photoAlt} fill sizes="160px" unoptimized={photo.startsWith("blob:") || photo.startsWith("/api/pet/photo/") || photo.startsWith("https://")} className="object-cover object-[50%_60%]" />
            : <div aria-hidden className="grid h-full w-full place-items-center text-[clamp(24px,12cqw,56px)] font-extrabold text-amber-900">{name.charAt(0)}</div>}
        </div>
        <div className="flex min-w-0 flex-1 flex-col justify-center">
          <p data-card="name" className="truncate text-[clamp(15px,6.4cqw,32px)] font-extrabold leading-tight tracking-tight">{name}</p>
          <dl className="mt-[.5em] grid gap-[.2em] text-[clamp(9px,3.2cqw,14px)]">
            {rows.map(([k, v]) => <div key={k} data-card="row" className="flex min-w-0 gap-[.4em]"><dt className="shrink-0 text-white/55">{k}</dt><dd className="truncate font-semibold">{v}</dd></div>)}
          </dl>
        </div>
        {qr && <div className="flex w-[22%] shrink-0 flex-col items-center justify-center gap-[.3em]">
          <div data-card="qr" className="aspect-square w-full rounded-[.6rem] bg-white p-[6%]">
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL del QR existente, generado localmente */}
            <img src={qr} alt={`Código QR de la ficha de ${name}`} className="size-full" />
          </div>
          {code && <span data-card="code" className="w-full break-all text-center font-mono text-[clamp(6px,1.9cqw,10px)] leading-tight text-white/70">{code}</span>}
        </div>}
      </div>

      <p data-card="footer" className="absolute inset-x-0 bottom-0 bg-black/30 px-[5%] py-[2.2%] text-[clamp(7px,2.4cqw,11px)] text-white/75">
        Identificación complementaria · no es un documento oficial · smartnfc.cl
      </p>
    </div>
    {downloadName && <figcaption className="mt-3">
      <button type="button" onClick={() => void download()} disabled={state === "busy"}
        className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-[#1c1917] px-4 font-bold text-white disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600">
        <Download size={18} aria-hidden /> {state === "busy" ? "Generando…" : "Descargar carnet (PNG)"}
      </button>
      {state === "error" && <p role="alert" className="mt-2 text-sm font-semibold text-red-700">No se pudo generar el carnet. Inténtalo nuevamente.</p>}
    </figcaption>}
  </figure>;
}
