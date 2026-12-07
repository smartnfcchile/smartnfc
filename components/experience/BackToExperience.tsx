// Botón visible para volver a SmartNFC Experience desde cada demo. Solo se usa en rutas /experiencia/*.
import Link from "next/link";
import { EXPERIENCE_HOME, withKeychain } from "../../lib/experience/navigation";

export default function BackToExperience({ k, label = "SmartNFC Experience" }: { k: string | null; label?: string }) {
  return (
    <Link href={withKeychain(EXPERIENCE_HOME, k)} data-experience-back
      className="fixed left-3 top-3 z-50 inline-flex min-h-11 items-center gap-1.5 rounded-full border border-white/20 bg-[#07101F]/90 px-4 text-sm font-bold text-white shadow-lg shadow-black/30 backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#93C5FD]"
      style={{ top: "max(12px, env(safe-area-inset-top))" }}>
      <span aria-hidden>←</span> {label}
    </Link>
  );
}

/** Aviso discreto de demostración (datos ficticios / acciones simuladas). */
export function DemoNote({ children }: { children: React.ReactNode }) {
  return <p className="mx-auto max-w-md px-6 py-4 text-center text-xs leading-relaxed text-slate-500">{children}</p>;
}
