-- CreateEnum
CREATE TYPE "CompanyAccountKind" AS ENUM ('ORGANIZATION', 'PERSONAL');

-- CreateEnum
CREATE TYPE "PetTagStatus" AS ENUM ('UNASSIGNED', 'ACTIVE', 'SUSPENDED', 'REPLACED', 'RETIRED');

-- CreateEnum
CREATE TYPE "PetScanSource" AS ENUM ('UNKNOWN', 'DIRECT', 'QR_MARKED', 'NFC_MARKED');

-- CreateEnum
CREATE TYPE "PetContactConsent" AS ENUM ('TUTOR_DECLARED');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "accountKind" "CompanyAccountKind";

-- CreateTable
CREATE TABLE "Pet" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "species" TEXT NOT NULL,
    "breed" TEXT,
    "ageLabel" TEXT,
    "photoUrl" TEXT,
    "traits" TEXT[],
    "approachTips" TEXT[],
    "showBreed" BOOLEAN NOT NULL DEFAULT true,
    "showAge" BOOLEAN NOT NULL DEFAULT true,
    "showTraits" BOOLEAN NOT NULL DEFAULT true,
    "showApproach" BOOLEAN NOT NULL DEFAULT true,
    "isLost" BOOLEAN NOT NULL DEFAULT false,
    "lostSince" TIMESTAMP(3),
    "lostPlace" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Pet_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetContact" (
    "id" TEXT NOT NULL,
    "petId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relation" TEXT,
    "phone" TEXT NOT NULL,
    "showPublic" BOOLEAN NOT NULL DEFAULT false,
    "allowWhatsapp" BOOLEAN NOT NULL DEFAULT false,
    "allowCall" BOOLEAN NOT NULL DEFAULT false,
    "consent" "PetContactConsent" NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "consentByUserId" TEXT NOT NULL,
    "consentRevokedAt" TIMESTAMP(3),
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PetContact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetTagBatch" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PetTagBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetTag" (
    "id" TEXT NOT NULL,
    "publicCode" TEXT NOT NULL,
    "activationCodeHash" TEXT,
    "activationCodeUsedAt" TIMESTAMP(3),
    "failedClaims" INTEGER NOT NULL DEFAULT 0,
    "batchId" TEXT,
    "status" "PetTagStatus" NOT NULL DEFAULT 'UNASSIGNED',
    "companyId" TEXT,
    "petId" TEXT,
    "activatedAt" TIMESTAMP(3),
    "suspendedAt" TIMESTAMP(3),
    "replacedAt" TIMESTAMP(3),
    "replacedById" TEXT,
    "activePetId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PetTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetProfileRight" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "origin" "ProfileRightOrigin" NOT NULL,
    "grantedByUserId" TEXT,
    "grantedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,

    CONSTRAINT "PetProfileRight_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetScan" (
    "id" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "petId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "source" "PetScanSource" NOT NULL DEFAULT 'UNKNOWN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PetScan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PetScanDaily" (
    "petId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "day" DATE NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "PetScanDaily_pkey" PRIMARY KEY ("petId","day")
);

-- CreateIndex
CREATE INDEX "Pet_companyId_ownerUserId_idx" ON "Pet"("companyId", "ownerUserId");

-- CreateIndex
CREATE UNIQUE INDEX "Pet_id_companyId_key" ON "Pet"("id", "companyId");

-- CreateIndex
CREATE INDEX "PetContact_petId_companyId_idx" ON "PetContact"("petId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PetTag_publicCode_key" ON "PetTag"("publicCode");

-- CreateIndex
CREATE UNIQUE INDEX "PetTag_activationCodeHash_key" ON "PetTag"("activationCodeHash");

-- CreateIndex
CREATE UNIQUE INDEX "PetTag_replacedById_key" ON "PetTag"("replacedById");

-- CreateIndex
CREATE UNIQUE INDEX "PetTag_activePetId_key" ON "PetTag"("activePetId");

-- CreateIndex
CREATE INDEX "PetTag_companyId_petId_status_idx" ON "PetTag"("companyId", "petId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "PetTag_id_companyId_key" ON "PetTag"("id", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PetTag_id_petId_companyId_key" ON "PetTag"("id", "petId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PetProfileRight_tagId_key" ON "PetProfileRight"("tagId");

-- CreateIndex
CREATE INDEX "PetProfileRight_companyId_idx" ON "PetProfileRight"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "PetProfileRight_tagId_companyId_key" ON "PetProfileRight"("tagId", "companyId");

-- CreateIndex
CREATE INDEX "PetScan_petId_createdAt_idx" ON "PetScan"("petId", "createdAt");

-- CreateIndex
CREATE INDEX "PetScan_createdAt_idx" ON "PetScan"("createdAt");

-- CreateIndex
CREATE INDEX "PetScanDaily_companyId_idx" ON "PetScanDaily"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "User_id_companyId_key" ON "User"("id", "companyId");

-- AddForeignKey
ALTER TABLE "Pet" ADD CONSTRAINT "Pet_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Pet" ADD CONSTRAINT "Pet_ownerUserId_companyId_fkey" FOREIGN KEY ("ownerUserId", "companyId") REFERENCES "User"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetContact" ADD CONSTRAINT "PetContact_petId_companyId_fkey" FOREIGN KEY ("petId", "companyId") REFERENCES "Pet"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "PetTagBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_petId_companyId_fkey" FOREIGN KEY ("petId", "companyId") REFERENCES "Pet"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_replacedById_petId_companyId_fkey" FOREIGN KEY ("replacedById", "petId", "companyId") REFERENCES "PetTag"("id", "petId", "companyId") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "PetProfileRight" ADD CONSTRAINT "PetProfileRight_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetProfileRight" ADD CONSTRAINT "PetProfileRight_tagId_companyId_fkey" FOREIGN KEY ("tagId", "companyId") REFERENCES "PetTag"("id", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetScan" ADD CONSTRAINT "PetScan_tagId_petId_companyId_fkey" FOREIGN KEY ("tagId", "petId", "companyId") REFERENCES "PetTag"("id", "petId", "companyId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetScan" ADD CONSTRAINT "PetScan_petId_companyId_fkey" FOREIGN KEY ("petId", "companyId") REFERENCES "Pet"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PetScanDaily" ADD CONSTRAINT "PetScanDaily_petId_companyId_fkey" FOREIGN KEY ("petId", "companyId") REFERENCES "Pet"("id", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─── Restricciones SmartNFC Pet no expresables en schema.prisma ───────────────

-- Chapitas: estado coherente con tenant/mascota; código privado de un solo uso;
-- activePetId = petId solo mientras ACTIVE (índice único => una activa por mascota).
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_state_check" CHECK (
  (status IN ('UNASSIGNED','RETIRED') AND "petId" IS NULL AND "companyId" IS NULL AND "replacedById" IS NULL)
  OR (status IN ('ACTIVE','SUSPENDED','REPLACED') AND "petId" IS NOT NULL AND "companyId" IS NOT NULL));
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_activation_code_check" CHECK ((status = 'UNASSIGNED') = ("activationCodeHash" IS NOT NULL));
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_active_pet_check" CHECK ("activePetId" IS NOT DISTINCT FROM (CASE WHEN status = 'ACTIVE' THEN "petId" END));
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_codes_check" CHECK (length("publicCode") >= 10 AND "failedClaims" >= 0);
ALTER TABLE "PetTagBatch" ADD CONSTRAINT "PetTagBatch_quantity_check" CHECK ("quantity" > 0);

ALTER TABLE "Pet" ADD CONSTRAINT "Pet_validity_check" CHECK (length(trim("name")) > 0 AND (NOT "isLost" OR "lostSince" IS NOT NULL));
-- Consentimiento revocado: el contacto deja de ser público y pierde sus botones.
ALTER TABLE "PetContact" ADD CONSTRAINT "PetContact_validity_check" CHECK (
  length(trim("name")) > 0 AND "phone" ~ '^\+[1-9][0-9]{7,14}$'
  AND ("consentRevokedAt" IS NULL OR (NOT "showPublic" AND NOT "allowWhatsapp" AND NOT "allowCall")));
ALTER TABLE "PetScanDaily" ADD CONSTRAINT "PetScanDaily_count_check" CHECK ("count" >= 0);

-- Los datos Pet nunca cambian de empresa (misma regla que Card/Lead).
CREATE TRIGGER "Pet_prevent_company_transfer" BEFORE UPDATE OF "companyId" ON "Pet"
FOR EACH ROW EXECUTE FUNCTION prevent_business_tenant_transfer();
CREATE TRIGGER "PetContact_prevent_company_transfer" BEFORE UPDATE OF "companyId" ON "PetContact"
FOR EACH ROW EXECUTE FUNCTION prevent_business_tenant_transfer();
CREATE TRIGGER "PetProfileRight_prevent_company_transfer" BEFORE UPDATE OF "companyId" ON "PetProfileRight"
FOR EACH ROW EXECUTE FUNCTION prevent_business_tenant_transfer();
CREATE TRIGGER "PetScan_prevent_company_transfer" BEFORE UPDATE OF "companyId" ON "PetScan"
FOR EACH ROW EXECUTE FUNCTION prevent_business_tenant_transfer();

-- Mascotas solo en tenants PERSONAL; un tenant con mascotas no deja de ser PERSONAL.
CREATE OR REPLACE FUNCTION pet_require_personal_tenant()
RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Company" WHERE id = NEW."companyId" AND "accountKind" = 'PERSONAL') THEN
    RAISE EXCEPTION 'Las mascotas solo pueden pertenecer a una cuenta personal.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Pet_require_personal_tenant" BEFORE INSERT OR UPDATE OF "companyId" ON "Pet"
FOR EACH ROW EXECUTE FUNCTION pet_require_personal_tenant();

CREATE OR REPLACE FUNCTION pet_keep_personal_tenant()
RETURNS trigger AS $$
BEGIN
  IF OLD."accountKind" = 'PERSONAL' AND NEW."accountKind" IS DISTINCT FROM 'PERSONAL'
     AND EXISTS (SELECT 1 FROM "Pet" WHERE "companyId" = OLD.id) THEN
    RAISE EXCEPTION 'Una cuenta personal con mascotas no puede cambiar de clasificación.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "Company_keep_personal_tenant" BEFORE UPDATE OF "accountKind" ON "Company"
FOR EACH ROW EXECUTE FUNCTION pet_keep_personal_tenant();

-- Transiciones de chapita: RETIRED es terminal; una chapita asignada no cambia de
-- mascota ni de tenant (salvo al retirarse); la reposición no se reescribe.
CREATE OR REPLACE FUNCTION pet_tag_guard_transition()
RETURNS trigger AS $$
BEGIN
  IF OLD.status = 'RETIRED' THEN
    RAISE EXCEPTION 'Una chapita retirada no puede modificarse.';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
       (OLD.status = 'UNASSIGNED' AND NEW.status IN ('ACTIVE','RETIRED'))
    OR (OLD.status = 'ACTIVE'     AND NEW.status IN ('SUSPENDED','REPLACED','RETIRED'))
    OR (OLD.status = 'SUSPENDED'  AND NEW.status IN ('ACTIVE','REPLACED','RETIRED'))
    OR (OLD.status = 'REPLACED'   AND NEW.status = 'RETIRED')) THEN
    RAISE EXCEPTION 'Transición de chapita no permitida: % -> %', OLD.status, NEW.status;
  END IF;
  IF NEW.status <> 'RETIRED' AND OLD."petId" IS NOT NULL
     AND (NEW."petId" IS DISTINCT FROM OLD."petId" OR NEW."companyId" IS DISTINCT FROM OLD."companyId") THEN
    RAISE EXCEPTION 'Una chapita asignada no puede cambiar de mascota ni de cuenta.';
  END IF;
  IF NEW.status <> 'RETIRED' AND OLD."replacedById" IS NOT NULL AND NEW."replacedById" IS DISTINCT FROM OLD."replacedById" THEN
    RAISE EXCEPTION 'La reposición de una chapita no puede reescribirse.';
  END IF;
  IF NEW."publicCode" IS DISTINCT FROM OLD."publicCode" THEN
    RAISE EXCEPTION 'El código público de una chapita es inmutable.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PetTag_guard_transition" BEFORE UPDATE ON "PetTag"
FOR EACH ROW EXECUTE FUNCTION pet_tag_guard_transition();
