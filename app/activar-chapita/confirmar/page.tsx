import type { Metadata } from "next";
import { requirePetPage } from "../../../lib/pet/flags";
import ConfirmSignup from "./ConfirmSignup";

// Confirmación de correo del registro Pet. El token viaja en el fragmento (#t=…): no llega al servidor en la carga,
// no queda en registros ni en Referer. La confirmación exige pulsar el botón (los escáneres de enlaces no la consumen).
export const metadata: Metadata = { title: "Confirmar correo | SmartNFC Pet", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default async function ConfirmarPage() {
  await requirePetPage();
  return <ConfirmSignup />;
}
