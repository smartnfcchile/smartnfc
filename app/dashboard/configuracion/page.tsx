import { hasCapability } from "../../../lib/entitlements";
import { getCurrentUserContext } from "../../../lib/permissions";
import { isCompanyAdminRole } from "../../../lib/profile-edit-policy";
import { prisma } from "../../../lib/prisma";
import ConfiguracionClient from "./ConfiguracionClient";

export default async function ConfiguracionPage() {
  const user = await getCurrentUserContext();
  // Misma regla que /dashboard/configuracion/perfiles y el menú lateral.
  const canEditPolicy = isCompanyAdminRole(user.role) && (await hasCapability(user.companyId, "PROFILE_EDIT_POLICY"));
  // Tutores de SmartNFC Pet (cuenta personal): Configuración simplificada, sin la vista de identidad visual.
  const company = await prisma.company.findUnique({ where: { id: user.companyId }, select: { accountKind: true } });
  return <ConfiguracionClient canEditPolicy={canEditPolicy} showBrandPreview={company?.accountKind !== "PERSONAL"} />;
}
