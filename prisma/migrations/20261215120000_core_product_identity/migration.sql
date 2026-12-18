-- SmartNFC Core · P1 — identidad universal de productos físicos (catálogo, lotes de fabricación, unidades).
-- ADITIVA: crea 4 tipos, 3 tablas, sus restricciones y triggers, y carga los 8 SKU Pet en estado REFERENCE.
-- No modifica ni reescribe ninguna fila existente. Sobre tablas existentes solo agrega FK entrantes
-- (ProductionBatch → PetTagBatch, ProductUnit → PetTag) y un trigger de pertenencia en "PetTag", que solo se
-- dispara al insertar una chapita con lote o al cambiar su "batchId" (ningún flujo actual cambia "batchId").
-- El trigger de transiciones existente pet_tag_guard_transition() NO se modifica.
--
-- Bloqueos: CREATE TRIGGER y ADD FOREIGN KEY toman SHARE ROW EXCLUSIVE sobre "PetTag"/"PetTagBatch" (bloquean
-- escrituras, no lecturas) durante la DDL. lock_timeout evita quedar encolado detrás de una transacción larga y
-- bloquear a su vez el tráfico: si no obtiene el bloqueo en 5 s, la migración falla sin cambios y se reintenta.
-- La validación de las FK nuevas es instantánea (tablas nuevas, vacías).
--
-- Rollback (SOLO mientras no existan registros reales; ver docs/CORE_P1_PRODUCT_IDENTITY.md, «Recuperación»):
--   DROP TRIGGER "PetTag_guard_production_membership_ins" ON "PetTag";
--   DROP TRIGGER "PetTag_guard_production_membership_upd" ON "PetTag";
--   DROP TABLE "ProductUnit", "ProductionBatch", "ProductSku";
--   DROP FUNCTION pet_tag_guard_production_membership(), product_unit_guard(), production_batch_guard(),
--     production_batch_complete(), product_sku_guard();
--   DROP TYPE "ProductUnitProductionStatus", "ProductionBatchStatus", "ProductSpecStatus", "ProductLine";
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ProductLine" AS ENUM ('PET');

-- CreateEnum
CREATE TYPE "ProductSpecStatus" AS ENUM ('REFERENCE', 'CONFIRMED');

-- CreateEnum
CREATE TYPE "ProductionBatchStatus" AS ENUM ('APPROVED', 'IN_PRODUCTION', 'RECEIVED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ProductUnitProductionStatus" AS ENUM ('REGISTERED');

-- CreateTable
CREATE TABLE "ProductSku" (
    "id" TEXT NOT NULL,
    "sku" VARCHAR(40) NOT NULL,
    "line" "ProductLine" NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "widthMm" DECIMAL(6,2),
    "heightMm" DECIMAL(6,2),
    "material" VARCHAR(120),
    "chipModel" VARCHAR(80),
    "specStatus" "ProductSpecStatus" NOT NULL DEFAULT 'REFERENCE',
    "commercialOfferId" VARCHAR(60),
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductSku_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductionBatch" (
    "id" TEXT NOT NULL,
    "ref" VARCHAR(40) NOT NULL,
    "line" "ProductLine" NOT NULL,
    "petTagBatchId" TEXT,
    "label" VARCHAR(80) NOT NULL,
    "generatedAt" TIMESTAMP(3) NOT NULL,
    "plannedQuantity" INTEGER NOT NULL,
    "unitCount" INTEGER NOT NULL,
    "manifestSha256" CHAR(64) NOT NULL,
    "manifestVersion" INTEGER NOT NULL,
    "manifestNumbering" VARCHAR(40) NOT NULL,
    "manifestOrigin" VARCHAR(100) NOT NULL,
    "status" "ProductionBatchStatus" NOT NULL DEFAULT 'APPROVED',
    "createdByUserId" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductionBatch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductUnit" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "line" "ProductLine" NOT NULL,
    "serial" INTEGER NOT NULL,
    "petTagId" TEXT,
    "skuId" TEXT,
    "productionStatus" "ProductUnitProductionStatus" NOT NULL DEFAULT 'REGISTERED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductUnit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductSku_sku_key" ON "ProductSku"("sku");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatch_ref_key" ON "ProductionBatch"("ref");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatch_petTagBatchId_key" ON "ProductionBatch"("petTagBatchId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatch_manifestSha256_key" ON "ProductionBatch"("manifestSha256");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatch_id_line_key" ON "ProductionBatch"("id", "line");

-- CreateIndex
CREATE UNIQUE INDEX "ProductUnit_petTagId_key" ON "ProductUnit"("petTagId");

-- CreateIndex
CREATE INDEX "ProductUnit_skuId_idx" ON "ProductUnit"("skuId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductUnit_batchId_serial_key" ON "ProductUnit"("batchId", "serial");

-- AddForeignKey
ALTER TABLE "ProductionBatch" ADD CONSTRAINT "ProductionBatch_petTagBatchId_fkey" FOREIGN KEY ("petTagBatchId") REFERENCES "PetTagBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_batchId_line_fkey" FOREIGN KEY ("batchId", "line") REFERENCES "ProductionBatch"("id", "line") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_petTagId_fkey" FOREIGN KEY ("petTagId") REFERENCES "PetTag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ─── Restricciones de dominio ───────────────────────────────────────────────────────────────────────────
ALTER TABLE "ProductSku"
  ADD CONSTRAINT "ProductSku_sku_format" CHECK ("sku" ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'),
  ADD CONSTRAINT "ProductSku_name_present" CHECK (length(btrim("name")) > 0),
  ADD CONSTRAINT "ProductSku_attributes_object" CHECK (jsonb_typeof("attributes") = 'object'),
  ADD CONSTRAINT "ProductSku_dimensions_positive" CHECK (("widthMm" IS NULL OR "widthMm" > 0) AND ("heightMm" IS NULL OR "heightMm" > 0));

ALTER TABLE "ProductionBatch"
  ADD CONSTRAINT "ProductionBatch_ref_format" CHECK ("ref" ~ '^[A-Z0-9]+(-[A-Z0-9]+)*$'),
  ADD CONSTRAINT "ProductionBatch_quantities_positive" CHECK ("unitCount" > 0 AND "plannedQuantity" > 0),
  ADD CONSTRAINT "ProductionBatch_sha256_format" CHECK ("manifestSha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ProductionBatch_manifest_version_positive" CHECK ("manifestVersion" > 0),
  -- Cada familia exige su lote de origen.
  ADD CONSTRAINT "ProductionBatch_source_batch" CHECK ("line" <> 'PET' OR "petTagBatchId" IS NOT NULL);

ALTER TABLE "ProductUnit"
  ADD CONSTRAINT "ProductUnit_serial_positive" CHECK ("serial" >= 1),
  -- Exactamente UNA identidad de origen por unidad (al sumar familias se agrega su columna aquí).
  ADD CONSTRAINT "ProductUnit_one_source" CHECK (num_nonnulls("petTagId") = 1),
  ADD CONSTRAINT "ProductUnit_source_matches_line" CHECK ("line" <> 'PET' OR "petTagId" IS NOT NULL);

-- ─── Catálogo: código permanente, sin eliminación física ───────────────────────────────────────────────
CREATE FUNCTION product_sku_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los SKU no se eliminan: deshabilítalos.';
  END IF;
  IF NEW."id" IS DISTINCT FROM OLD."id" OR NEW."sku" IS DISTINCT FROM OLD."sku" OR NEW."line" IS DISTINCT FROM OLD."line" THEN
    RAISE EXCEPTION 'El código y la familia de un SKU son permanentes.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductSku_guard" BEFORE UPDATE OR DELETE ON "ProductSku"
FOR EACH ROW EXECUTE FUNCTION product_sku_guard();

-- ─── Lote: inmutable salvo el estado (solo avanza); sin eliminación ────────────────────────────────────
CREATE FUNCTION production_batch_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los lotes de fabricación no se eliminan.';
  END IF;
  IF (NEW."id", NEW."ref", NEW."line", NEW."petTagBatchId", NEW."label", NEW."generatedAt", NEW."plannedQuantity",
      NEW."unitCount", NEW."manifestSha256", NEW."manifestVersion", NEW."manifestNumbering", NEW."manifestOrigin",
      NEW."createdByUserId", NEW."importedAt")
     IS DISTINCT FROM
     (OLD."id", OLD."ref", OLD."line", OLD."petTagBatchId", OLD."label", OLD."generatedAt", OLD."plannedQuantity",
      OLD."unitCount", OLD."manifestSha256", OLD."manifestVersion", OLD."manifestNumbering", OLD."manifestOrigin",
      OLD."createdByUserId", OLD."importedAt") THEN
    RAISE EXCEPTION 'Los datos de un lote de fabricación registrado son inmutables.';
  END IF;
  IF NEW."status" < OLD."status" THEN
    RAISE EXCEPTION 'El estado de fabricación solo avanza: % -> %', OLD."status", NEW."status";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionBatch_guard" BEFORE UPDATE OR DELETE ON "ProductionBatch"
FOR EACH ROW EXECUTE FUNCTION production_batch_guard();

-- Al confirmar la transacción que crea el lote: exactamente unitCount unidades y, en Pet, una por cada chapita
-- del lote de origen. Nunca puede confirmarse un lote parcial ni con chapitas sin numerar.
CREATE FUNCTION production_batch_complete() RETURNS trigger AS $$
DECLARE b "ProductionBatch"%ROWTYPE; units INTEGER; tags INTEGER;
BEGIN
  SELECT * INTO b FROM "ProductionBatch" WHERE "id" = NEW."id";
  SELECT count(*) INTO units FROM "ProductUnit" WHERE "batchId" = b."id";
  IF units <> b."unitCount" THEN
    RAISE EXCEPTION 'Lote % incompleto: % de % unidades.', b."ref", units, b."unitCount";
  END IF;
  IF b."line" = 'PET' THEN
    SELECT count(*) INTO tags FROM "PetTag" WHERE "batchId" = b."petTagBatchId";
    IF tags <> b."unitCount" THEN
      RAISE EXCEPTION 'Lote %: el lote de origen tiene % chapitas y el manifiesto % unidades.', b."ref", tags, b."unitCount";
    END IF;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER "ProductionBatch_complete" AFTER INSERT ON "ProductionBatch"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION production_batch_complete();

-- ─── Unidad: numeración e identidad inmutables; coherencia con lote, origen y SKU; sin eliminación ────────
CREATE FUNCTION product_unit_guard() RETURNS trigger AS $$
DECLARE b "ProductionBatch"%ROWTYPE; tag_batch TEXT; sku_line "ProductLine"; sku_active BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las unidades de fabricación no se eliminan.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF (NEW."id", NEW."batchId", NEW."line", NEW."serial", NEW."petTagId", NEW."createdAt")
       IS DISTINCT FROM (OLD."id", OLD."batchId", OLD."line", OLD."serial", OLD."petTagId", OLD."createdAt") THEN
      RAISE EXCEPTION 'La numeración y la identidad de una unidad son inmutables.';
    END IF;
    IF NEW."skuId" IS DISTINCT FROM OLD."skuId" AND OLD."productionStatus" <> 'REGISTERED' THEN
      RAISE EXCEPTION 'El SKU solo puede corregirse antes del control de calidad.';
    END IF;
  ELSE
    SELECT * INTO b FROM "ProductionBatch" WHERE "id" = NEW."batchId";
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Lote de fabricación inexistente.';
    END IF;
    IF NEW."serial" > b."unitCount" THEN
      RAISE EXCEPTION 'Número de fabricación % fuera del rango 1..% del lote %.', NEW."serial", b."unitCount", b."ref";
    END IF;
    IF NEW."line" = 'PET' THEN
      -- FOR SHARE: una chapita no puede cambiar de lote mientras se registra su unidad.
      SELECT "batchId" INTO tag_batch FROM "PetTag" WHERE "id" = NEW."petTagId" FOR SHARE;
      IF tag_batch IS DISTINCT FROM b."petTagBatchId" THEN
        RAISE EXCEPTION 'La chapita no pertenece al lote de origen de %.', b."ref";
      END IF;
    END IF;
  END IF;
  IF NEW."skuId" IS NOT NULL AND (TG_OP = 'INSERT' OR NEW."skuId" IS DISTINCT FROM OLD."skuId") THEN
    SELECT "line", "active" INTO sku_line, sku_active FROM "ProductSku" WHERE "id" = NEW."skuId" FOR SHARE;
    IF sku_line IS DISTINCT FROM NEW."line" THEN
      RAISE EXCEPTION 'El SKU pertenece a otra familia de producto.';
    END IF;
    IF NOT sku_active THEN
      RAISE EXCEPTION 'El SKU está deshabilitado y no puede asignarse.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductUnit_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductUnit"
FOR EACH ROW EXECUTE FUNCTION product_unit_guard();

-- ─── PetTag: pertenencia al lote congelada una vez registrada en producción ────────────────────────────
-- Solo cubre la pertenencia al lote: (a) una chapita con unidad no cambia de lote; (b) un lote ya registrado
-- no admite chapitas nuevas ni trasladadas (serían unidades ajenas al manifiesto aprobado).
-- FOR SHARE sobre PetTagBatch espera a una importación en curso (que lo bloquea FOR UPDATE) antes de comprobar.
CREATE FUNCTION pet_tag_guard_production_membership() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND EXISTS (SELECT 1 FROM "ProductUnit" WHERE "petTagId" = OLD."id") THEN
    RAISE EXCEPTION 'La chapita está registrada en un lote de fabricación: no puede cambiar de lote.';
  END IF;
  IF NEW."batchId" IS NOT NULL THEN
    PERFORM 1 FROM "PetTagBatch" WHERE "id" = NEW."batchId" FOR SHARE;
    IF EXISTS (SELECT 1 FROM "ProductionBatch" WHERE "petTagBatchId" = NEW."batchId") THEN
      RAISE EXCEPTION 'El lote ya está registrado en fabricación: no admite chapitas nuevas.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "PetTag_guard_production_membership_ins" BEFORE INSERT ON "PetTag"
FOR EACH ROW WHEN (NEW."batchId" IS NOT NULL) EXECUTE FUNCTION pet_tag_guard_production_membership();
CREATE TRIGGER "PetTag_guard_production_membership_upd" BEFORE UPDATE OF "batchId" ON "PetTag"
FOR EACH ROW WHEN (OLD."batchId" IS DISTINCT FROM NEW."batchId") EXECUTE FUNCTION pet_tag_guard_production_membership();

-- ─── Catálogo inicial: 8 modelos SmartNFC Pet, especificaciones REFERENCIALES ──────────────────────────
-- Dimensiones referenciales (diámetro); material y chip sin definir hasta la validación física con Reny.
INSERT INTO "ProductSku" ("id", "sku", "line", "name", "attributes", "widthMm", "heightMm", "specStatus", "active", "updatedAt") VALUES
  ('sku_pet_std_pm', 'PET-STD-PM', 'PET', 'Chapita Pet estándar · perro macho',  '{"tier":"STD","species":"DOG","sex":"M","shape":"ROUND"}', 30, 30, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_std_ph', 'PET-STD-PH', 'PET', 'Chapita Pet estándar · perro hembra', '{"tier":"STD","species":"DOG","sex":"F","shape":"ROUND"}', 30, 30, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_std_gm', 'PET-STD-GM', 'PET', 'Chapita Pet estándar · gato macho',   '{"tier":"STD","species":"CAT","sex":"M","shape":"ROUND"}', 25, 25, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_std_gh', 'PET-STD-GH', 'PET', 'Chapita Pet estándar · gato hembra',  '{"tier":"STD","species":"CAT","sex":"F","shape":"ROUND"}', 25, 25, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_pre_pm', 'PET-PRE-PM', 'PET', 'Chapita Pet premium · perro macho',   '{"tier":"PRE","species":"DOG","sex":"M","shape":"ROUND"}', 30, 30, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_pre_ph', 'PET-PRE-PH', 'PET', 'Chapita Pet premium · perro hembra',  '{"tier":"PRE","species":"DOG","sex":"F","shape":"ROUND"}', 30, 30, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_pre_gm', 'PET-PRE-GM', 'PET', 'Chapita Pet premium · gato macho',    '{"tier":"PRE","species":"CAT","sex":"M","shape":"ROUND"}', 27, 27, 'REFERENCE', true, CURRENT_TIMESTAMP),
  ('sku_pet_pre_gh', 'PET-PRE-GH', 'PET', 'Chapita Pet premium · gato hembra',   '{"tier":"PRE","species":"CAT","sex":"F","shape":"ROUND"}', 27, 27, 'REFERENCE', true, CURRENT_TIMESTAMP)
ON CONFLICT ("sku") DO NOTHING;
