import type { Metadata } from "next";
import { requirePetPage } from "../../../lib/pet/flags";
import LegalDraft from "../LegalDraft";

export const metadata: Metadata = { title: "Política de privacidad | SmartNFC Pet", robots: { index: false, follow: false } };

export default async function Page() {
  await requirePetPage();
  return <LegalDraft doc="privacy" />;
}
