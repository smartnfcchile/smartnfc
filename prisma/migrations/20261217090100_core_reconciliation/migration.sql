-- SmartNFC Core · P3c — conciliación de chapita (QR), chip NFC aprobado y tarjeta de activación.
-- ADITIVA: 5 tipos, 5 tablas nuevas y 1 columna opcional en "ProductUnit" (sin valor por defecto: no reescribe la tabla).
-- No toca "PetTag" ni sus códigos (públicos o privados): la tarjeta se vincula por el SHA-256 de un código de
-- conciliación generado FUERA DE LÍNEA; SmartNFC nunca recibe el código privado ni guarda el de conciliación.
-- Redefine (CREATE OR REPLACE, sin editar migraciones históricas) product_unit_qc_guard de P3b para admitir
-- QC_APPROVED → RECONCILED (con evidencia completa) y RECONCILED → QC_APPROVED (solo tras reponer la tarjeta).
--
-- Invariantes garantizados en la base (además de la aplicación):
--  · Importaciones, eventos y autorizaciones son inmutables; tarjetas e intentos no se eliminan.
--  · Una sola tarjeta VIGENTE por unidad (índice parcial); numeración de tarjetas correlativa por unidad;
--    una tarjeta solo pasa de ACTIVE a REVOKED (con motivo, autor y fecha); un código de conciliación es único.
--  · Un intento cerrado es inmutable; su identidad no cambia; la secuencia avanza de a uno.
--  · RECONCILED exige un intento real, cerrado como RECONCILED, con QR, lectura NFC (UID = chip aprobado de la
--    unidad, código leído = el de la unidad) y tarjeta VIGENTE de ESA unidad, todo en el mismo intento.
--  · Los intentos simulados nunca cambian el estado de una unidad (pueden cerrar como RECONCILED solo como ensayo).
--
-- Rollback (SOLO en bases desechables o sin registros reales; ver docs/CORE_P3C_RECONCILIATION.md):
--   restaurar product_unit_qc_guard y su trigger desde 20261216090100_core_qc_station;
--   ALTER TABLE "ProductUnit" DROP COLUMN "reconcileAttemptId";
--   DROP TABLE "ProductReconcileEvent", "ProductReconcileAttempt", "ProductReconcileGrant", "ProductActivationCard", "ProductActivationCardImport";
--   DROP FUNCTION product_card_import_guard(), product_activation_card_guard(), product_reconcile_grant_guard(),
--     product_reconcile_attempt_guard(), product_reconcile_event_guard();
--   DROP TYPE "ActivationCardStatus", "ActivationCardImportKind", "ReconcileStep", "ReconcileResult", "ReconcileEventType";
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ActivationCardStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "ActivationCardImportKind" AS ENUM ('INITIAL', 'REPLACEMENT');

-- CreateEnum
CREATE TYPE "ReconcileStep" AS ENUM ('IDENTIFIED', 'NFC_VERIFIED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ReconcileResult" AS ENUM ('RECONCILED', 'MISMATCH', 'BLOCKED', 'CANCELLED', 'INTERRUPTED');

-- CreateEnum
CREATE TYPE "ReconcileEventType" AS ENUM ('QR', 'NFC_READ', 'CARD', 'CLOSE');

-- AlterTable
ALTER TABLE "ProductUnit" ADD COLUMN     "reconcileAttemptId" TEXT;

-- CreateTable
CREATE TABLE "ProductActivationCardImport" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "kind" "ActivationCardImportKind" NOT NULL,
    "manifestSha256" CHAR(64) NOT NULL,
    "cardCount" INTEGER NOT NULL,
    "reason" VARCHAR(300),
    "importedByUserId" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductActivationCardImport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductActivationCard" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "importId" TEXT NOT NULL,
    "cardSeq" INTEGER NOT NULL,
    "reconcileSha256" CHAR(64) NOT NULL,
    "status" "ActivationCardStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    "revokedByUserId" TEXT,
    "revokeReason" VARCHAR(300),

    CONSTRAINT "ProductActivationCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductReconcileGrant" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProductReconcileGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductReconcileAttempt" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "unitId" TEXT,
    "operatorUserId" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "attemptNo" INTEGER,
    "grantId" TEXT,
    "qrClass" VARCHAR(24) NOT NULL,
    "qrCode" VARCHAR(40),
    "serial" INTEGER,
    "expectedUrl" VARCHAR(200),
    "expectedUid" VARCHAR(40),
    "nfcUid" VARCHAR(40),
    "cardId" TEXT,
    "step" "ReconcileStep" NOT NULL DEFAULT 'IDENTIFIED',
    "seq" INTEGER NOT NULL DEFAULT 0,
    "lastRequestId" VARCHAR(64),
    "lastResponse" JSONB,
    "lastRequestSha256" CHAR(64),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "result" "ReconcileResult",
    "reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "ProductReconcileAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProductReconcileEvent" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" "ReconcileEventType" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "uid" VARCHAR(40),
    "readCode" VARCHAR(40),
    "cardId" TEXT,
    "classification" VARCHAR(32),
    "detail" VARCHAR(160),

    CONSTRAINT "ProductReconcileEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductActivationCardImport_manifestSha256_key" ON "ProductActivationCardImport"("manifestSha256");

-- CreateIndex
CREATE INDEX "ProductActivationCardImport_batchId_idx" ON "ProductActivationCardImport"("batchId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductActivationCard_reconcileSha256_key" ON "ProductActivationCard"("reconcileSha256");

-- CreateIndex
CREATE UNIQUE INDEX "ProductActivationCard_unitId_cardSeq_key" ON "ProductActivationCard"("unitId", "cardSeq");

-- CreateIndex
CREATE INDEX "ProductReconcileGrant_unitId_idx" ON "ProductReconcileGrant"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "ProductReconcileAttempt_grantId_key" ON "ProductReconcileAttempt"("grantId");

-- CreateIndex
CREATE INDEX "ProductReconcileAttempt_batchId_startedAt_idx" ON "ProductReconcileAttempt"("batchId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductReconcileAttempt_unitId_attemptNo_key" ON "ProductReconcileAttempt"("unitId", "attemptNo");

-- CreateIndex
CREATE UNIQUE INDEX "ProductReconcileEvent_attemptId_seq_key" ON "ProductReconcileEvent"("attemptId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "ProductUnit_reconcileAttemptId_key" ON "ProductUnit"("reconcileAttemptId");

-- AddForeignKey
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_reconcileAttemptId_fkey" FOREIGN KEY ("reconcileAttemptId") REFERENCES "ProductReconcileAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductActivationCardImport" ADD CONSTRAINT "ProductActivationCardImport_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductActivationCard" ADD CONSTRAINT "ProductActivationCard_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductActivationCard" ADD CONSTRAINT "ProductActivationCard_importId_fkey" FOREIGN KEY ("importId") REFERENCES "ProductActivationCardImport"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileGrant" ADD CONSTRAINT "ProductReconcileGrant_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileAttempt" ADD CONSTRAINT "ProductReconcileAttempt_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ProductionStationSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileAttempt" ADD CONSTRAINT "ProductReconcileAttempt_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileAttempt" ADD CONSTRAINT "ProductReconcileAttempt_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileAttempt" ADD CONSTRAINT "ProductReconcileAttempt_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ProductReconcileGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileAttempt" ADD CONSTRAINT "ProductReconcileAttempt_cardId_fkey" FOREIGN KEY ("cardId") REFERENCES "ProductActivationCard"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProductReconcileEvent" ADD CONSTRAINT "ProductReconcileEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "ProductReconcileAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Restricciones de forma ──────────────────────────────────────────────────────────────────────────────
ALTER TABLE "ProductActivationCardImport" ADD CONSTRAINT "ProductActivationCardImport_sha" CHECK ("manifestSha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ProductActivationCardImport_count" CHECK ("cardCount" BETWEEN 1 AND 5000),
  ADD CONSTRAINT "ProductActivationCardImport_reason" CHECK (("kind" = 'REPLACEMENT') = ("reason" IS NOT NULL AND length(btrim("reason")) >= 10));
ALTER TABLE "ProductActivationCard" ADD CONSTRAINT "ProductActivationCard_sha" CHECK ("reconcileSha256" ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "ProductActivationCard_seq" CHECK ("cardSeq" BETWEEN 1 AND 99),
  ADD CONSTRAINT "ProductActivationCard_revoked" CHECK (("status" = 'REVOKED') = ("revokedAt" IS NOT NULL AND "revokedByUserId" IS NOT NULL
    AND "revokeReason" IS NOT NULL AND length(btrim("revokeReason")) >= 10));
CREATE UNIQUE INDEX "ProductActivationCard_one_active_per_unit" ON "ProductActivationCard"("unitId") WHERE "status" = 'ACTIVE';
ALTER TABLE "ProductReconcileGrant" ADD CONSTRAINT "ProductReconcileGrant_reason" CHECK (length(btrim("reason")) >= 10),
  ADD CONSTRAINT "ProductReconcileGrant_expiry" CHECK ("expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + interval '24 hours');
ALTER TABLE "ProductReconcileAttempt" ADD CONSTRAINT "ProductReconcileAttempt_reasons" CHECK (cardinality("reasons") <= 12),
  ADD CONSTRAINT "ProductReconcileAttempt_closed" CHECK (("closedAt" IS NULL) = ("result" IS NULL) AND ("closedAt" IS NULL) = ("step" <> 'CLOSED')),
  ADD CONSTRAINT "ProductReconcileAttempt_idem" CHECK (("lastRequestId" IS NULL) = ("lastRequestSha256" IS NULL)),
  ADD CONSTRAINT "ProductReconcileAttempt_unit_fields" CHECK ("unitId" IS NULL OR ("attemptNo" IS NOT NULL AND "serial" IS NOT NULL AND "qrCode" IS NOT NULL AND "expectedUrl" IS NOT NULL));
-- Una sola conciliación real abierta por unidad y una sola operación abierta por sesión.
CREATE UNIQUE INDEX "ProductReconcileAttempt_open_unit" ON "ProductReconcileAttempt"("unitId") WHERE "closedAt" IS NULL AND NOT "simulated";
CREATE UNIQUE INDEX "ProductReconcileAttempt_open_session" ON "ProductReconcileAttempt"("sessionId") WHERE "closedAt" IS NULL;

-- ─── Importaciones de manifiestos de tarjetas: inmutables ────────────────────────────────────────────────
CREATE FUNCTION product_card_import_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Las importaciones de tarjetas no se modifican ni se eliminan.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductActivationCardImport_guard" BEFORE UPDATE OR DELETE ON "ProductActivationCardImport"
FOR EACH ROW EXECUTE FUNCTION product_card_import_guard();

-- ─── Tarjetas: correlativas por unidad, del mismo lote que su importación, solo ACTIVE → REVOKED ───────────
CREATE FUNCTION product_activation_card_guard() RETURNS trigger AS $$
DECLARE imp "ProductActivationCardImport"%ROWTYPE; unit_batch TEXT; last_seq INTEGER;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las tarjetas de activación no se eliminan (se anulan).';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ACTIVE' OR NEW."revokedAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Una tarjeta se registra vigente.';
    END IF;
    SELECT * INTO imp FROM "ProductActivationCardImport" WHERE "id" = NEW."importId";
    SELECT "batchId" INTO unit_batch FROM "ProductUnit" WHERE "id" = NEW."unitId" FOR UPDATE;
    IF imp."batchId" IS DISTINCT FROM unit_batch THEN
      RAISE EXCEPTION 'La tarjeta pertenece a otro lote.';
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
  IF OLD."status" <> 'ACTIVE' OR NEW."status" <> 'REVOKED'
     OR (NEW."id", NEW."unitId", NEW."importId", NEW."cardSeq", NEW."reconcileSha256", NEW."createdAt")
        IS DISTINCT FROM (OLD."id", OLD."unitId", OLD."importId", OLD."cardSeq", OLD."reconcileSha256", OLD."createdAt") THEN
    RAISE EXCEPTION 'Una tarjeta solo puede anularse una vez; sus datos son inmutables.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductActivationCard_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductActivationCard"
FOR EACH ROW EXECUTE FUNCTION product_activation_card_guard();

-- ─── Autorizaciones para volver a conciliar: inmutables, solo para unidades aprobadas sin conciliar ─────────
CREATE FUNCTION product_reconcile_grant_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Las autorizaciones de conciliación no se modifican ni se eliminan.';
  END IF;
  IF (SELECT "productionStatus" FROM "ProductUnit" WHERE "id" = NEW."unitId") <> 'QC_APPROVED' THEN
    RAISE EXCEPTION 'Solo se autoriza una nueva conciliación de unidades aprobadas y no conciliadas.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductReconcileGrant_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductReconcileGrant"
FOR EACH ROW EXECUTE FUNCTION product_reconcile_grant_guard();

-- ─── Intentos de conciliación ───────────────────────────────────────────────────────────────────────────
CREATE FUNCTION product_reconcile_attempt_guard() RETURNS trigger AS $$
DECLARE s "ProductionStationSession"%ROWTYPE; g "ProductReconcileGrant"%ROWTYPE; c "ProductActivationCard"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los intentos de conciliación no se eliminan.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO s FROM "ProductionStationSession" WHERE "id" = NEW."sessionId";
    IF NOT FOUND OR s."closedAt" IS NOT NULL OR s."expiresAt" <= now() OR s."batchId" <> NEW."batchId"
       OR NEW."simulated" <> (s."method" = 'SIMULATED') THEN
      RAISE EXCEPTION 'Sesión de producción inválida, cerrada o vencida para este intento.';
    END IF;
    IF NEW."unitId" IS NOT NULL AND (SELECT "batchId" FROM "ProductUnit" WHERE "id" = NEW."unitId") <> NEW."batchId" THEN
      RAISE EXCEPTION 'La unidad no pertenece al lote de la sesión.';
    END IF;
    IF NEW."grantId" IS NOT NULL THEN
      SELECT * INTO g FROM "ProductReconcileGrant" WHERE "id" = NEW."grantId";
      IF g."unitId" IS DISTINCT FROM NEW."unitId" OR g."expiresAt" <= now() OR NEW."simulated" THEN
        RAISE EXCEPTION 'Autorización de conciliación inválida, de otra unidad o vencida.';
      END IF;
    END IF;
    IF NEW."result" = 'RECONCILED' THEN
      RAISE EXCEPTION 'Un intento no nace conciliado.';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."closedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Un intento de conciliación cerrado es inmutable.';
  END IF;
  IF (NEW."sessionId", NEW."batchId", NEW."unitId", NEW."operatorUserId", NEW."simulated", NEW."attemptNo", NEW."grantId", NEW."qrClass",
      NEW."qrCode", NEW."serial", NEW."expectedUrl", NEW."expectedUid", NEW."startedAt", NEW."expiresAt")
     IS DISTINCT FROM (OLD."sessionId", OLD."batchId", OLD."unitId", OLD."operatorUserId", OLD."simulated", OLD."attemptNo", OLD."grantId", OLD."qrClass",
      OLD."qrCode", OLD."serial", OLD."expectedUrl", OLD."expectedUid", OLD."startedAt", OLD."expiresAt") THEN
    RAISE EXCEPTION 'La identidad de un intento de conciliación es inmutable.';
  END IF;
  IF NEW."seq" <> OLD."seq" + 1 THEN
    RAISE EXCEPTION 'Secuencia de intento no válida (acción antigua o repetida).';
  END IF;
  IF OLD."nfcUid" IS NOT NULL AND NEW."nfcUid" IS DISTINCT FROM OLD."nfcUid" OR OLD."cardId" IS NOT NULL AND NEW."cardId" IS DISTINCT FROM OLD."cardId" THEN
    RAISE EXCEPTION 'La evidencia registrada de un intento no cambia.';
  END IF;
  IF NEW."result" = 'RECONCILED' THEN
    SELECT * INTO c FROM "ProductActivationCard" WHERE "id" = NEW."cardId";
    IF NEW."unitId" IS NULL OR NEW."nfcUid" IS NULL OR NEW."nfcUid" IS DISTINCT FROM NEW."expectedUid"
       OR c."unitId" IS DISTINCT FROM NEW."unitId" OR c."status" IS DISTINCT FROM 'ACTIVE'
       OR NEW."nfcUid" IS DISTINCT FROM (SELECT "chipUid" FROM "ProductUnit" WHERE "id" = NEW."unitId")
       OR NOT EXISTS (SELECT 1 FROM "ProductReconcileEvent" e WHERE e."attemptId" = NEW."id" AND e."type" = 'QR' AND e."ok" AND e."readCode" = NEW."qrCode")
       OR NOT EXISTS (SELECT 1 FROM "ProductReconcileEvent" e WHERE e."attemptId" = NEW."id" AND e."type" = 'NFC_READ' AND e."ok"
                      AND e."uid" = NEW."nfcUid" AND e."readCode" = NEW."qrCode")
       OR NOT EXISTS (SELECT 1 FROM "ProductReconcileEvent" e WHERE e."attemptId" = NEW."id" AND e."type" = 'CARD' AND e."ok" AND e."cardId" = NEW."cardId") THEN
      RAISE EXCEPTION 'Conciliación rechazada: falta evidencia completa del intento (QR, chip aprobado y tarjeta vigente de la misma unidad).';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductReconcileAttempt_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductReconcileAttempt"
FOR EACH ROW EXECUTE FUNCTION product_reconcile_attempt_guard();

-- ─── Eventos de conciliación: solo se agregan, en orden, a intentos abiertos ────────────────────────────
CREATE FUNCTION product_reconcile_event_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Los eventos de conciliación no se modifican ni se eliminan.';
  END IF;
  IF (SELECT "closedAt" FROM "ProductReconcileAttempt" WHERE "id" = NEW."attemptId" FOR UPDATE) IS NOT NULL THEN
    RAISE EXCEPTION 'El intento ya está cerrado: no admite eventos.';
  END IF;
  IF NEW."seq" <> coalesce((SELECT max("seq") FROM "ProductReconcileEvent" WHERE "attemptId" = NEW."attemptId"), 0) + 1 THEN
    RAISE EXCEPTION 'Secuencia de eventos no consecutiva.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductReconcileEvent_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductReconcileEvent"
FOR EACH ROW EXECUTE FUNCTION product_reconcile_event_guard();

-- ─── ProductUnit: P3b + conciliación ────────────────────────────────────────────────────────────────────
-- Igual que en 20261216090100_core_qc_station, más: el intento de conciliación solo cambia junto con las
-- transiciones QC_APPROVED → RECONCILED (con evidencia) y RECONCILED → QC_APPROVED (tarjeta repuesta).
CREATE OR REPLACE FUNCTION product_unit_qc_guard() RETURNS trigger AS $$
DECLARE a "ProductQcAttempt"%ROWTYPE; r "ProductReconcileAttempt"%ROWTYPE; latest INTEGER; ok_edge BOOLEAN;
BEGIN
  IF OLD."chipUid" IS NOT NULL AND NEW."chipUid" IS DISTINCT FROM OLD."chipUid" THEN
    RAISE EXCEPTION 'El UID asociado a una unidad no se reasigna ni se libera.';
  END IF;
  IF NEW."productionStatus" = OLD."productionStatus" THEN
    IF NEW."qcAttemptId" IS DISTINCT FROM OLD."qcAttemptId" OR NEW."chipUid" IS DISTINCT FROM OLD."chipUid"
       OR NEW."reconcileAttemptId" IS DISTINCT FROM OLD."reconcileAttemptId" THEN
      RAISE EXCEPTION 'El intento y el UID de una unidad solo cambian junto con su estado de producción.';
    END IF;
    RETURN NEW;
  END IF;
  -- Conciliación (P3c)
  IF NEW."productionStatus" = 'RECONCILED' OR OLD."productionStatus" = 'RECONCILED' THEN
    IF NEW."qcAttemptId" IS DISTINCT FROM OLD."qcAttemptId" OR NEW."chipUid" IS DISTINCT FROM OLD."chipUid" THEN
      RAISE EXCEPTION 'La conciliación no cambia el intento de control de calidad ni el UID.';
    END IF;
    IF OLD."productionStatus" = 'QC_APPROVED' AND NEW."productionStatus" = 'RECONCILED' THEN
      SELECT * INTO r FROM "ProductReconcileAttempt" WHERE "id" = NEW."reconcileAttemptId";
      SELECT max("attemptNo") INTO latest FROM "ProductReconcileAttempt" WHERE "unitId" = NEW."id";
      IF r."id" IS NULL OR r."unitId" IS DISTINCT FROM NEW."id" OR r."simulated" OR r."result" IS DISTINCT FROM 'RECONCILED'
         OR r."attemptNo" <> latest OR r."nfcUid" IS DISTINCT FROM NEW."chipUid"
         OR NOT EXISTS (SELECT 1 FROM "ProductActivationCard" c WHERE c."id" = r."cardId" AND c."unitId" = NEW."id" AND c."status" = 'ACTIVE') THEN
        RAISE EXCEPTION 'RECONCILED exige el intento de conciliación real más reciente de esta unidad, conciliado con su chip y su tarjeta vigente.';
      END IF;
    ELSIF OLD."productionStatus" = 'RECONCILED' AND NEW."productionStatus" = 'QC_APPROVED' THEN
      SELECT * INTO r FROM "ProductReconcileAttempt" WHERE "id" = OLD."reconcileAttemptId";
      IF NEW."reconcileAttemptId" IS NOT NULL
         OR EXISTS (SELECT 1 FROM "ProductActivationCard" c WHERE c."id" = r."cardId" AND c."status" = 'ACTIVE') THEN
        RAISE EXCEPTION 'Una unidad conciliada solo vuelve a aprobada cuando su tarjeta se anula por reposición.';
      END IF;
    ELSE
      RAISE EXCEPTION 'Transición de producción no permitida: % -> %.', OLD."productionStatus", NEW."productionStatus";
    END IF;
    NEW."qcUpdatedAt" := now();
    RETURN NEW;
  END IF;
  IF NEW."reconcileAttemptId" IS DISTINCT FROM OLD."reconcileAttemptId" THEN
    RAISE EXCEPTION 'El intento de conciliación solo cambia al conciliar o al reponer la tarjeta.';
  END IF;
  -- Programación y control de calidad (P3b, sin cambios)
  ok_edge := (OLD."productionStatus", NEW."productionStatus") IN (
    ('REGISTERED', 'PROGRAMMING'), ('REGISTERED', 'QC_APPROVED'), ('REGISTERED', 'QC_REJECTED'), ('REGISTERED', 'QC_REVIEW'),
    ('PROGRAMMING', 'PROGRAMMED'), ('PROGRAMMING', 'QC_REVIEW'),
    ('PROGRAMMED', 'QC_APPROVED'), ('PROGRAMMED', 'QC_REJECTED'), ('PROGRAMMED', 'QC_REVIEW'),
    ('QC_REVIEW', 'PROGRAMMING'), ('QC_REVIEW', 'QC_APPROVED'), ('QC_REVIEW', 'QC_REJECTED'),
    ('QC_APPROVED', 'QC_REVIEW'), ('QC_REJECTED', 'QC_REVIEW'));
  IF NOT ok_edge THEN
    RAISE EXCEPTION 'Transición de producción no permitida: % -> %.', OLD."productionStatus", NEW."productionStatus";
  END IF;
  IF NEW."qcAttemptId" IS NULL THEN
    RAISE EXCEPTION 'Todo cambio de estado de producción debe asociarse a un intento de control de calidad.';
  END IF;
  SELECT * INTO a FROM "ProductQcAttempt" WHERE "id" = NEW."qcAttemptId";
  SELECT max("attemptNo") INTO latest FROM "ProductQcAttempt" WHERE "unitId" = NEW."id";
  IF a."unitId" IS DISTINCT FROM NEW."id" OR a."simulated" OR a."attemptNo" <> latest THEN
    RAISE EXCEPTION 'El cambio de estado debe provenir del intento real más reciente de esta misma unidad.';
  END IF;
  IF NEW."productionStatus" = 'PROGRAMMING' AND NOT (a."closedAt" IS NULL AND a."step" = 'WRITE_AUTHORIZED'
       AND a."preUid" IS NOT NULL AND NEW."chipUid" = a."preUid") THEN
    RAISE EXCEPTION 'PROGRAMMING exige una autorización de escritura abierta con el UID del chip reservado.';
  END IF;
  IF NEW."productionStatus" = 'PROGRAMMED' AND NOT (a."closedAt" IS NULL AND a."step" = 'WRITTEN') THEN
    RAISE EXCEPTION 'PROGRAMMED exige una escritura informada en el intento actual.';
  END IF;
  IF NEW."productionStatus" = 'QC_APPROVED' AND NOT (a."result" = 'APPROVED' AND NEW."chipUid" IS NOT NULL AND NEW."chipUid" = a."preUid") THEN
    RAISE EXCEPTION 'QC_APPROVED exige que el intento actual esté aprobado con el UID de la unidad.';
  END IF;
  IF NEW."productionStatus" = 'QC_REJECTED' AND a."result" IS DISTINCT FROM 'REJECTED' THEN
    RAISE EXCEPTION 'QC_REJECTED exige que el intento actual esté rechazado.';
  END IF;
  IF NEW."chipUid" IS DISTINCT FROM OLD."chipUid" AND NEW."productionStatus" NOT IN ('PROGRAMMING', 'QC_APPROVED') THEN
    RAISE EXCEPTION 'El UID solo se reserva al autorizar la escritura o al aprobar una verificación.';
  END IF;
  NEW."qcUpdatedAt" := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER "ProductUnit_qc_guard" ON "ProductUnit";
CREATE TRIGGER "ProductUnit_qc_guard" BEFORE UPDATE OF "productionStatus", "chipUid", "qcAttemptId", "reconcileAttemptId" ON "ProductUnit"
FOR EACH ROW EXECUTE FUNCTION product_unit_qc_guard();
