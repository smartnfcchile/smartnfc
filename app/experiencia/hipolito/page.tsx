import type { Metadata } from "next";
import BackToExperience from "../../../components/experience/BackToExperience";
import HipolitoDemo from "../../../components/experience/HipolitoDemo";
import { keychainId, type SearchParams } from "../../../lib/experience/navigation";

// Demo de SmartNFC Pet. Sin base de datos, sin alertas reales y sin registrar lecturas en el motor Pet.
export const metadata: Metadata = { title: "Hipólito · SmartNFC Pet · SmartNFC Experience", robots: { index: false, follow: false } };

export default async function HipolitoPage({ searchParams }: { searchParams: SearchParams }) {
  const k = keychainId((await searchParams).k);
  return <><BackToExperience k={k} /><HipolitoDemo /></>;
}
