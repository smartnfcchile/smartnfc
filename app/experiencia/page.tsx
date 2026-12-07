import type { Metadata } from "next";
import ExperienceLanding from "../../components/experience/ExperienceLanding";
import { EXPERIENCE_SHARE } from "../../content/experience";

// SmartNFC Experience: landing general (sin llavero). Estática, sin base de datos. No indexar hasta aprobar.
export const metadata: Metadata = {
  title: "SmartNFC Experience",
  description: EXPERIENCE_SHARE.text,
  alternates: { canonical: "/experiencia" },
  robots: { index: false, follow: false },
};

export default function ExperienciaPage() {
  return <ExperienceLanding k={null} />;
}
