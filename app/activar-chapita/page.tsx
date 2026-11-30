import type { Metadata } from "next";
import { prisma } from "../../lib/prisma";
import { getCurrentUserContext } from "../../lib/permissions";
import { getPanelData } from "../../lib/pet/repo";
import { petLabSignup, petSignupEnabled } from "../../lib/pet/activation";
import ActivationWizard, { type ActivationContext } from "./ActivationWizard";
import { requirePetPage } from "../../lib/pet/flags";

// Ruta de activación independiente de la ficha pública. No indexable; sin datos privados en la URL.
export const metadata: Metadata = { title: "Activar chapita | SmartNFC Pet", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ActivarChapitaPage() {
  await requirePetPage();
  return <ActivationWizard context={await activationContext()} signupEnabled={petSignupEnabled()} lab={petLabSignup()} />;
}

async function activationContext(): Promise<ActivationContext> {
  const user = await getCurrentUserContext().catch(() => null);
  if (!user) return { kind: "anonymous" };
  const company = await prisma.company.findUnique({ where: { id: user.companyId }, select: { accountKind: true } });
  if (company?.accountKind !== "PERSONAL") return { kind: "not-personal" };
  const pets = await getPanelData({ userId: user.id, companyId: user.companyId });
  return { kind: "tutor", name: user.name ?? "", pets: pets.map(p => ({ id: p.id, name: p.name, photo: p.photoUrl, linkable: !p.tag })) };
}
