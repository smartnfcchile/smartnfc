import { redirect } from "next/navigation";
import { prisma } from "../../../lib/prisma";
import { getCurrentUserContext } from "../../../lib/permissions";
import { loadPanel } from "../../../lib/pet/panel-view";
import PetPanel from "../../demo/pet/panel/PetPanel";
import * as actions from "./actions";
import DeleteAccountCard from "./DeleteAccountCard";
import { requirePetPage } from "../../../lib/pet/flags";
import { petPhotoStore } from "../../../lib/pet/photo-store";

export const metadata = { title: "Mis mascotas | SmartNFC Pet", robots: { index: false } };

export default async function MascotasPage() {
  await requirePetPage();
  const user = await getCurrentUserContext().catch(() => redirect("/login"));
  const company = await prisma.company.findUnique({ where: { id: user.companyId }, select: { accountKind: true } });
  // Solo cuentas personales (D1). La primera chapita no exige capability previa (D3): el panel permite activarla.
  if (company?.accountKind !== "PERSONAL") {
    return <div className="mx-auto max-w-xl rounded-3xl bg-white p-6 text-center shadow-sm">
      <h1 className="text-xl font-bold">Mis mascotas</h1>
      <p className="mt-2 text-stone-600">SmartNFC Pet está disponible solo para cuentas personales.</p>
    </div>;
  }
  const pets = await loadPanel({ userId: user.id, companyId: user.companyId });
  return <div className="-m-4 sm:m-0">
    <PetPanel initial={pets} live={{ userName: user.name ?? "tutor", photoUploads: !!petPhotoStore(), actions: {
      savePet: actions.savePet, setPhoto: actions.setPhoto, removePhoto: actions.removePhoto, setVisibility: actions.setVisibility, setLost: actions.setLost,
      addContact: actions.addContact, setContact: actions.setContact, revokeContact: actions.revokeContact, createPet: actions.createPet,
      claimTag: actions.claimTag, setTagStatus: actions.setTagStatus, replaceTag: actions.replaceTag,
    } }} />
    <DeleteAccountCard />
  </div>;
}
