import { requireSuperadminPage } from "../access";
import { getPetAdminStats, listBatches, listPetAudit, searchTags, tagOrigin, PET_COMMERCIAL_ORIGIN } from "../../../lib/pet/inventory";
import MascotasAdminClient from "./MascotasAdminClient";
import { isProductionDeployment } from "../../../lib/pet/flags";
import { requirePetPage } from "../../../lib/pet/flags";

export const dynamic = "force-dynamic";

export default async function SuperadminMascotasPage() {
  await requirePetPage();
  await requireSuperadminPage();
  const [stats, batches, tags, audit] = await Promise.all([getPetAdminStats(), listBatches(), searchTags({}), listPetAudit()]);
  let labOrigin: string | null = null;
  try { labOrigin = tagOrigin("LAB"); } catch { labOrigin = null; }
  return <MascotasAdminClient initial={{ stats, batches, tags, audit }} origin={PET_COMMERCIAL_ORIGIN} labOrigin={labOrigin !== PET_COMMERCIAL_ORIGIN ? labOrigin : null} commercialAllowed={isProductionDeployment()} />;
}
