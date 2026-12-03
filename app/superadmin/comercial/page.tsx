import { redirect } from "next/navigation";
import { requireSuperadminPage } from "../access";

// Sección Comercial (B2): por ahora solo contiene Solicitudes.
export default async function ComercialPage() {
  await requireSuperadminPage();
  redirect("/superadmin/comercial/solicitudes");
}
