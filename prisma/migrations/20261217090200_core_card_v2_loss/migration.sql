-- SmartNFC Core · P3c (correcciones) — derivación v2 con clave de tarjetas, y anulación por DAÑO o EXTRAVÍO con cuarentena.
-- ADITIVA: 2 tipos, 7 columnas opcionales (sin valores por defecto: no reescriben tablas) y 1 tabla nueva.
-- No toca "PetTag" ni ningún código privado. Redefine (CREATE OR REPLACE) product_activation_card_guard de
-- 20261217090100_core_reconciliation (no se edita una migración aplicada).
--
-- Invariantes nuevos en la base:
--  · Una tarjeta nueva solo proviene de un manifiesto con derivación v2 (huella y propósito de la clave registrados).
--  · Anular exige el motivo: DAMAGED con constancia de destrucción (quién y cuándo); LOST sin constancia y con cuarentena.
--  · Una unidad con cuarentena abierta no recibe tarjetas nuevas. La cuarentena solo se libera una vez, con motivo y
--    autor (tarjeta recuperada y destruida), y nunca se elimina.
--
-- Rollback (SOLO bases desechables o sin registros): restaurar product_activation_card_guard desde 20261217090100;
--   DROP TABLE "ProductCardQuarantine"; DROP FUNCTION product_card_quarantine_guard();
--   ALTER TABLE "ProductActivationCard" DROP CONSTRAINT "ProductActivationCard_revoke_kind", DROP COLUMN "revokeKind",
--     DROP COLUMN "destructionConfirmedAt", DROP COLUMN "destructionConfirmedByUserId", DROP COLUMN "destructionWitness";
--   ALTER TABLE "ProductActivationCardImport" DROP CONSTRAINT "ProductActivationCardImport_derivation",
--     DROP COLUMN "derivationVersion", DROP COLUMN "keyId", DROP COLUMN "keyPurpose";
--   DROP TYPE "ActivationCardRevokeKind", "ActivationCardKeyPurpose";
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ActivationCardRevokeKind" AS ENUM ('DAMAGED', 'LOST');

-- CreateEnum
CREATE TYPE "ActivationCardKeyPurpose" AS ENUM ('LAB', 'PRODUCTION');

-- AlterTable
ALTER TABLE "ProductActivationCard" ADD COLUMN     "destructionConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "destructionConfirmedByUserId" TEXT,
ADD COLUMN     "destructionWitness" VARCHAR(120),
ADD COLUMN     "revokeKind" "ActivationCardRevokeKind";

-- AlterTable
ALTER TABLE "ProductActivationCardImport" ADD COLUMN     "derivationVersion" INTEGER,
ADD COLUMN     "keyId" CHAR(16),
ADD COLUMN     "keyPurpose" "ActivationCardKeyPurpose";

-- CreateTable
CREATE TABLE "ProductCardQuarantine" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "cardId" TEXT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMP(3),
    "releasedByUserId" TEXT,
    "releaseReason" VARCHAR(300),

    CONSTRAINT "ProductCardQuarantine_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductCardQuarantine_cardId_key" ON "ProductCardQuarantine"("cardId");

-- CreateIndex
CREATE INDEX "ProductCardQuarantine_unitId_idx" ON "ProductCardQuarantine"("unitId");

-- AddForeignKey
ALTER TABLE "ProductCardQuarantine" ADD CONSTRAINT "ProductCardQuarantine_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductCardQuarantine" ADD CONSTRAINT "ProductCardQuarantine_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "ProductActivationCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Restricciones ──────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE "ProductActivationCardImport" ADD CONSTRAINT "ProductActivationCardImport_derivation" CHECK (
  ("derivationVersion" IS NULL AND "keyId" IS NULL AND "keyPurpose" IS NULL)
  OR ("derivationVersion" = 2 AND "keyId" ~ '^[0-9a-f]{16}$' AND "keyPurpose" IS NOT NULL));
-- NOT VALID: se exige a toda fila nueva o modificada; las tarjetas anuladas antes de esta migración (solo en bases de
-- prueba: no existen tarjetas reales) no tienen motivo y, al ser inmutables, no vuelven a escribirse.
ALTER TABLE "ProductActivationCard" ADD CONSTRAINT "ProductActivationCard_revoke_kind" CHECK (
  ("status" = 'ACTIVE' AND "revokeKind" IS NULL AND "destructionConfirmedAt" IS NULL AND "destructionConfirmedByUserId" IS NULL AND "destructionWitness" IS NULL)
  OR ("status" = 'REVOKED' AND "revokeKind" = 'DAMAGED' AND "destructionConfirmedAt" IS NOT NULL AND "destructionConfirmedByUserId" IS NOT NULL)
  OR ("status" = 'REVOKED' AND "revokeKind" = 'LOST' AND "destructionConfirmedAt" IS NULL AND "destructionConfirmedByUserId" IS NULL AND "destructionWitness" IS NULL)) NOT VALID;
ALTER TABLE "ProductCardQuarantine" ADD CONSTRAINT "ProductCardQuarantine_reason" CHECK (length(btrim("reason")) >= 10),
  ADD CONSTRAINT "ProductCardQuarantine_release" CHECK (("releasedAt" IS NULL) = ("releasedByUserId" IS NULL)
    AND ("releasedAt" IS NULL) = ("releaseReason" IS NULL) AND ("releaseReason" IS NULL OR length(btrim("releaseReason")) >= 10));
CREATE UNIQUE INDEX "ProductCardQuarantine_one_open_per_unit" ON "ProductCardQuarantine"("unitId") WHERE "releasedAt" IS NULL;

-- ─── Tarjetas (redefinición): v2 obligatoria, motivo de anulación y bloqueo por cuarentena ────────────────
CREATE OR REPLACE FUNCTION product_activation_card_guard() RETURNS trigger AS $$
DECLARE imp "ProductActivationCardImport"%ROWTYPE; unit_batch TEXT; last_seq INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las tarjetas de activación no se eliminan (se anulan).';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ACTIVE' OR NEW."revokedAt" IS NOT NULL OR NEW."revokeKind" IS NOT NULL THEN
      RAISE EXCEPTION 'Una tarjeta se registra vigente.';
    END IF;
    SELECT * INTO imp FROM "ProductActivationCardImport" WHERE "id" = NEW."importId";
    IF imp."derivationVersion" IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Solo se registran tarjetas con derivación v2 (clave de tarjetas).';
    END IF;
    SELECT "batchId" INTO unit_batch FROM "ProductUnit" WHERE "id" = NEW."unitId" FOR UPDATE;
    IF imp."batchId" IS DISTINCT FROM unit_batch THEN
      RAISE EXCEPTION 'La tarjeta pertenece a otro lote.';
    END IF;
    IF EXISTS (SELECT 1 FROM "ProductCardQuarantine" q WHERE q."unitId" = NEW."unitId" AND q."releasedAt" IS NULL) THEN
      RAISE EXCEPTION 'La unidad está en cuarentena por una tarjeta extraviada: no recibe tarjetas nuevas.';
    END IF;
    SELECT max("cardSeq") INTO last_seq FROM "ProductActivationCard" WHERE "unitId" = NEW."unitId";
    IF NEW."cardSeq" <> coalesce(last_seq, 0) + 1 THEN
      RAISE EXCEPTION 'Numeración de tarjeta no correlativa para la unidad (esperada %).', coalesce(last_seq, 0) + 1;
    END IF;
    IF (imp."kind" = 'INITIAL') <> (NEW."cardSeq" = 1) THEN
      RAISE EXCEPTION 'La tarjeta original lleva el número 1; las reposiciones, los siguientes.';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'ACTIVE' OR NEW."status" <> 'REVOKED' OR NEW."revokeKind" IS NULL
     OR (NEW."id", NEW."unitId", NEW."importId", NEW."cardSeq", NEW."reconcileSha256", NEW."createdAt")
        IS DISTINCT FROM (OLD."id", OLD."unitId", OLD."importId", OLD."cardSeq", OLD."reconcileSha256", OLD."createdAt") THEN
    RAISE EXCEPTION 'Una tarjeta solo puede anularse una vez, con motivo (daño o extravío); sus datos son inmutables.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ─── Cuarentena por extravío ────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION product_card_quarantine_guard() RETURNS trigger AS $$
DECLARE c "ProductActivationCard"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las cuarentenas no se eliminan.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO c FROM "ProductActivationCard" WHERE "id" = NEW."cardId";
    IF c."unitId" IS DISTINCT FROM NEW."unitId" OR c."status" IS DISTINCT FROM 'REVOKED' OR c."revokeKind" IS DISTINCT FROM 'LOST' OR NEW."releasedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'La cuarentena corresponde a una tarjeta anulada por extravío de esa misma unidad.';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."releasedAt" IS NOT NULL OR NEW."releasedAt" IS NULL
     OR (NEW."id", NEW."unitId", NEW."cardId", NEW."reason", NEW."createdByUserId", NEW."createdAt")
        IS DISTINCT FROM (OLD."id", OLD."unitId", OLD."cardId", OLD."reason", OLD."createdByUserId", OLD."createdAt") THEN
    RAISE EXCEPTION 'Una cuarentena solo se libera una vez; sus datos son inmutables.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductCardQuarantine_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductCardQuarantine"
FOR EACH ROW EXECUTE FUNCTION product_card_quarantine_guard();
