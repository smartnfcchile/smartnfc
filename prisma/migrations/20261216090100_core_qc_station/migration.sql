-- SmartNFC Core · P3b — estación de programación y control de calidad NFC.
-- ADITIVA: 6 tipos, 5 tablas nuevas y 3 columnas opcionales en "ProductUnit" (sin valor por defecto: no reescribe la
-- tabla). No modifica ninguna fila existente ni las funciones/triggers de P1 (product_unit_guard sigue igual: su regla
-- «el SKU solo se corrige en REGISTERED» bloquea el SKU desde la autorización de escritura, que pasa a PROGRAMMING).
-- No toca "PetTag": la activación comercial sigue siendo exclusiva de la solución Pet.
--
-- Invariantes garantizados en la base (además de la aplicación):
--  · Intentos, eventos, recepciones y autorizaciones de reproceso no se eliminan; un intento cerrado es inmutable;
--    los eventos y las autorizaciones son inmutables desde su creación.
--  · Un solo intento real abierto por unidad y una sola operación abierta por sesión (índices parciales únicos).
--  · Un UID de chip pertenece como máximo a una unidad y, una vez reservado, no cambia ni se libera.
--  · Una unidad solo cambia de estado de producción por el grafo permitido y asociada a SU intento real más reciente;
--    QC_APPROVED exige que ese intento esté cerrado como APPROVED con lectura previa, retiro y lectura posterior
--    propios, UID presente y coincidente, y URL leída = URL autorizada (comparada por SHA-256).
--  · Los intentos simulados nunca pueden cambiar el estado de una unidad ni reservar UID.
--  · La estación solo abre sesiones sobre lotes RECIBIDOS, y RECEIVED exige una recepción completa y conciliada.
--
-- Bloqueos: ALTER TABLE "ProductUnit" ADD COLUMN (sin default) y CREATE TRIGGER toman ACCESS EXCLUSIVE / SHARE ROW
-- EXCLUSIVE sobre "ProductUnit" un instante; lock_timeout evita quedar encolado. "PetTag" no se toca.
--
-- Rollback (SOLO en bases desechables o sin registros reales; ver docs/CORE_P3B_PROGRAMMING_STATION.md):
--   DROP TRIGGER "ProductUnit_qc_guard" ON "ProductUnit"; DROP TRIGGER "ProductionBatch_reception_guard" ON "ProductionBatch";
--   ALTER TABLE "ProductUnit" DROP COLUMN "qcAttemptId", DROP COLUMN "chipUid", DROP COLUMN "qcUpdatedAt";
--   DROP TABLE "ProductQcEvent", "ProductQcAttempt", "ProductQcReprocessGrant", "ProductionStationSession", "ProductionBatchReception";
--   DROP FUNCTION product_unit_qc_guard(), production_batch_reception_guard(), production_batch_reception_insert(),
--     production_station_session_guard(), product_qc_attempt_guard(), product_qc_event_guard(), product_qc_grant_guard();
--   DROP TYPE "QcStationMethod", "QcAttemptKind", "QcAttemptStep", "QcResult", "QcEventType", "QcPreReadClass";
SET lock_timeout = '5s';

CREATE TYPE "QcStationMethod" AS ENUM ('WEB_NFC', 'SIMULATED');
CREATE TYPE "QcAttemptKind" AS ENUM ('STANDARD', 'REPROCESS_VERIFY', 'REPROCESS_REWRITE');
CREATE TYPE "QcAttemptStep" AS ENUM ('IDENTIFIED', 'PRE_READ', 'WRITE_AUTHORIZED', 'WRITTEN', 'REMOVED', 'CLOSED');
CREATE TYPE "QcResult" AS ENUM ('APPROVED', 'REJECTED', 'BLOCKED_PRE_WRITE', 'REVIEW', 'CANCELLED', 'INTERRUPTED');
CREATE TYPE "QcEventType" AS ENUM ('QR', 'PRE_READ', 'WRITE_AUTHORIZED', 'WRITE_RESULT', 'REMOVAL', 'POST_READ', 'CLOSE');
CREATE TYPE "QcPreReadClass" AS ENUM ('BLANK', 'EXPECTED', 'OTHER_IDENTITY', 'FOREIGN');

-- ─── Recepción física del lote ──────────────────────────────────────────────────────────────────────────
CREATE TABLE "ProductionBatchReception" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "expectedQuantity" INTEGER NOT NULL,
    "receivedQuantity" INTEGER NOT NULL,
    "operatorUserId" TEXT NOT NULL,
    "notes" VARCHAR(500),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ProductionBatchReception_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductionBatchReception_quantities" CHECK ("expectedQuantity" > 0 AND "receivedQuantity" >= 0)
);
CREATE INDEX "ProductionBatchReception_batchId_idx" ON "ProductionBatchReception"("batchId");
ALTER TABLE "ProductionBatchReception" ADD CONSTRAINT "ProductionBatchReception_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Sesión de trabajo de la estación ────────────────────────────────────────────────────────────────────
CREATE TABLE "ProductionStationSession" (
    "id" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "operatorUserId" TEXT NOT NULL,
    "method" "QcStationMethod" NOT NULL,
    "deviceLabel" VARCHAR(60) NOT NULL,
    "userAgent" VARCHAR(200),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    CONSTRAINT "ProductionStationSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductionStationSession_window" CHECK ("expiresAt" > "startedAt" AND "expiresAt" <= "startedAt" + interval '12 hours'),
    CONSTRAINT "ProductionStationSession_device" CHECK (length(btrim("deviceLabel")) > 0)
);
CREATE INDEX "ProductionStationSession_batchId_idx" ON "ProductionStationSession"("batchId");
ALTER TABLE "ProductionStationSession" ADD CONSTRAINT "ProductionStationSession_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Autorización de reproceso (Superadmin, motivo obligatorio, vence, un solo uso) ────────────────────────
CREATE TABLE "ProductQcReprocessGrant" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "kind" "QcAttemptKind" NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "grantedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ProductQcReprocessGrant_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductQcReprocessGrant_kind" CHECK ("kind" IN ('REPROCESS_VERIFY', 'REPROCESS_REWRITE')),
    CONSTRAINT "ProductQcReprocessGrant_reason" CHECK (length(btrim("reason")) >= 10),
    CONSTRAINT "ProductQcReprocessGrant_window" CHECK ("expiresAt" > "createdAt" AND "expiresAt" <= "createdAt" + interval '24 hours')
);
CREATE INDEX "ProductQcReprocessGrant_unitId_idx" ON "ProductQcReprocessGrant"("unitId");
ALTER TABLE "ProductQcReprocessGrant" ADD CONSTRAINT "ProductQcReprocessGrant_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Intento de control de calidad (cabecera) ─────────────────────────────────────────────────────────────
CREATE TABLE "ProductQcAttempt" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "unitId" TEXT,
    "operatorUserId" TEXT NOT NULL,
    "simulated" BOOLEAN NOT NULL,
    "kind" "QcAttemptKind" NOT NULL DEFAULT 'STANDARD',
    "grantId" TEXT,
    "attemptNo" INTEGER,
    "qrClass" VARCHAR(24) NOT NULL,
    "qrCode" VARCHAR(40),
    "qrSha256" CHAR(64) NOT NULL,
    "skuId" TEXT,
    "skuCode" VARCHAR(40),
    "serial" INTEGER,
    "expectedUrl" VARCHAR(200),
    "preReadClass" "QcPreReadClass",
    "preUid" VARCHAR(40),
    "step" "QcAttemptStep" NOT NULL DEFAULT 'IDENTIFIED',
    "seq" INTEGER NOT NULL DEFAULT 0,
    "preReadTries" INTEGER NOT NULL DEFAULT 0,
    "writeAuthorizedAt" TIMESTAMP(3),
    "writeAuthExpiresAt" TIMESTAMP(3),
    "lastRequestId" VARCHAR(64),
    "lastResponse" JSONB,
    "lastRequestSha256" CHAR(64),
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "result" "QcResult",
    "reasons" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    CONSTRAINT "ProductQcAttempt_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductQcAttempt_closed_has_result" CHECK (("closedAt" IS NULL) = ("result" IS NULL)),
    CONSTRAINT "ProductQcAttempt_closed_step" CHECK (("closedAt" IS NULL) = ("step" <> 'CLOSED')),
    CONSTRAINT "ProductQcAttempt_unit_fields" CHECK (("unitId" IS NULL) = ("attemptNo" IS NULL) AND ("unitId" IS NULL) = ("expectedUrl" IS NULL)),
    CONSTRAINT "ProductQcAttempt_unknown_qr_blocked" CHECK ("unitId" IS NOT NULL OR ("result" = 'BLOCKED_PRE_WRITE' AND "kind" = 'STANDARD')),
    CONSTRAINT "ProductQcAttempt_grant_kind" CHECK (("grantId" IS NULL) = ("kind" = 'STANDARD')),
    CONSTRAINT "ProductQcAttempt_attempt_no" CHECK ("attemptNo" IS NULL OR "attemptNo" >= 1),
    CONSTRAINT "ProductQcAttempt_sha" CHECK ("qrSha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ProductQcAttempt_reasons" CHECK (cardinality("reasons") <= 12)
);
CREATE UNIQUE INDEX "ProductQcAttempt_unitId_attemptNo_key" ON "ProductQcAttempt"("unitId", "attemptNo");
CREATE UNIQUE INDEX "ProductQcAttempt_grantId_key" ON "ProductQcAttempt"("grantId");
-- Un solo intento REAL abierto por unidad, y una sola operación abierta por sesión.
CREATE UNIQUE INDEX "ProductQcAttempt_one_open_per_unit" ON "ProductQcAttempt"("unitId") WHERE "closedAt" IS NULL AND NOT "simulated";
CREATE UNIQUE INDEX "ProductQcAttempt_one_open_per_session" ON "ProductQcAttempt"("sessionId") WHERE "closedAt" IS NULL;
CREATE INDEX "ProductQcAttempt_batchId_startedAt_idx" ON "ProductQcAttempt"("batchId", "startedAt");
ALTER TABLE "ProductQcAttempt" ADD CONSTRAINT "ProductQcAttempt_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ProductionStationSession"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductQcAttempt" ADD CONSTRAINT "ProductQcAttempt_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductQcAttempt" ADD CONSTRAINT "ProductQcAttempt_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductQcAttempt" ADD CONSTRAINT "ProductQcAttempt_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ProductQcReprocessGrant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Eventos del intento (solo se agregan) ────────────────────────────────────────────────────────────────
-- Sin contenido completo de chips ajenos: solo clasificación, código SmartNFC reconocido y SHA-256 del contenido.
CREATE TABLE "ProductQcEvent" (
    "id" TEXT NOT NULL,
    "attemptId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "type" "QcEventType" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ok" BOOLEAN NOT NULL,
    "uid" VARCHAR(40),
    "recordCount" INTEGER,
    "recordType" VARCHAR(32),
    "contentSha256" CHAR(64),
    "readCode" VARCHAR(40),
    "classification" VARCHAR(32),
    "detail" VARCHAR(160),
    CONSTRAINT "ProductQcEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductQcEvent_seq" CHECK ("seq" >= 1),
    CONSTRAINT "ProductQcEvent_sha" CHECK ("contentSha256" IS NULL OR "contentSha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ProductQcEvent_records" CHECK ("recordCount" IS NULL OR "recordCount" BETWEEN 0 AND 16)
);
CREATE UNIQUE INDEX "ProductQcEvent_attemptId_seq_key" ON "ProductQcEvent"("attemptId", "seq");
ALTER TABLE "ProductQcEvent" ADD CONSTRAINT "ProductQcEvent_attemptId_fkey" FOREIGN KEY ("attemptId") REFERENCES "ProductQcAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── ProductUnit: UID complementario e intento asociado a la última transición ───────────────────────────
ALTER TABLE "ProductUnit" ADD COLUMN "chipUid" VARCHAR(40);
ALTER TABLE "ProductUnit" ADD COLUMN "qcAttemptId" TEXT;
ALTER TABLE "ProductUnit" ADD COLUMN "qcUpdatedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "ProductUnit_chipUid_key" ON "ProductUnit"("chipUid");
CREATE UNIQUE INDEX "ProductUnit_qcAttemptId_key" ON "ProductUnit"("qcAttemptId");
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_chipUid_format" CHECK ("chipUid" IS NULL OR "chipUid" ~ '^[0-9a-f]{2}(:[0-9a-f]{2}){3,15}$');
ALTER TABLE "ProductUnit" ADD CONSTRAINT "ProductUnit_qcAttemptId_fkey" FOREIGN KEY ("qcAttemptId") REFERENCES "ProductQcAttempt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Recepción: inmutable; cantidad esperada = unidades del lote; no después de RECEIVED ───────────────────
CREATE FUNCTION production_batch_reception_insert() RETURNS trigger AS $$
DECLARE b "ProductionBatch"%ROWTYPE;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Las recepciones registradas no se modifican ni se eliminan.';
  END IF;
  SELECT * INTO b FROM "ProductionBatch" WHERE "id" = NEW."batchId" FOR UPDATE;
  IF NEW."expectedQuantity" <> b."unitCount" THEN
    RAISE EXCEPTION 'La cantidad esperada (%) no coincide con las % unidades del lote %.', NEW."expectedQuantity", b."unitCount", b."ref";
  END IF;
  IF b."status" >= 'RECEIVED' THEN
    RAISE EXCEPTION 'El lote % ya tiene una recepción completa.', b."ref";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionBatchReception_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductionBatchReception"
FOR EACH ROW EXECUTE FUNCTION production_batch_reception_insert();

-- RECEIVED (o posterior) exige una recepción completa y conciliada. No modifica la función de P1.
CREATE FUNCTION production_batch_reception_guard() RETURNS trigger AS $$
BEGIN
  IF NEW."status" >= 'RECEIVED' AND OLD."status" < 'RECEIVED' AND NOT EXISTS (
       SELECT 1 FROM "ProductionBatchReception" r
       WHERE r."batchId" = NEW."id" AND r."receivedQuantity" = r."expectedQuantity" AND r."expectedQuantity" = NEW."unitCount") THEN
    RAISE EXCEPTION 'El lote % no tiene una recepción completa y conciliada.', NEW."ref";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionBatch_reception_guard" BEFORE UPDATE OF "status" ON "ProductionBatch"
FOR EACH ROW EXECUTE FUNCTION production_batch_reception_guard();

-- ─── Sesión: solo sobre lotes recibidos; solo puede cerrarse ──────────────────────────────────────────────
CREATE FUNCTION production_station_session_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las sesiones de producción no se eliminan.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NOT EXISTS (SELECT 1 FROM "ProductionBatch" WHERE "id" = NEW."batchId" AND "status" = 'RECEIVED') THEN
      RAISE EXCEPTION 'La estación solo opera sobre lotes con recepción completa (estado Recibido).';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."id", NEW."batchId", NEW."operatorUserId", NEW."method", NEW."deviceLabel", NEW."userAgent", NEW."startedAt", NEW."expiresAt")
     IS DISTINCT FROM (OLD."id", OLD."batchId", OLD."operatorUserId", OLD."method", OLD."deviceLabel", OLD."userAgent", OLD."startedAt", OLD."expiresAt")
     OR OLD."closedAt" IS NOT NULL OR NEW."closedAt" IS NULL THEN
    RAISE EXCEPTION 'Una sesión de producción solo puede cerrarse una vez.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionStationSession_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductionStationSession"
FOR EACH ROW EXECUTE FUNCTION production_station_session_guard();

-- ─── Autorización de reproceso: inmutable; solo para unidades ya procesadas ──────────────────────────────
CREATE FUNCTION product_qc_grant_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Las autorizaciones de reproceso no se modifican ni se eliminan.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "ProductUnit" WHERE "id" = NEW."unitId" AND "productionStatus" IN ('QC_APPROVED', 'QC_REVIEW', 'QC_REJECTED')) THEN
    RAISE EXCEPTION 'Solo se autoriza reproceso de unidades aprobadas, en revisión o rechazadas.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductQcReprocessGrant_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductQcReprocessGrant"
FOR EACH ROW EXECUTE FUNCTION product_qc_grant_guard();

-- ─── Intento: coherencia al crear; inmutable una vez cerrado; APPROVED solo con evidencia propia completa ──
CREATE FUNCTION product_qc_attempt_guard() RETURNS trigger AS $$
DECLARE s "ProductionStationSession"%ROWTYPE; g "ProductQcReprocessGrant"%ROWTYPE; u "ProductUnit"%ROWTYPE;
        pre "ProductQcEvent"%ROWTYPE; post "ProductQcEvent"%ROWTYPE; rem_seq INTEGER; wr_seq INTEGER; wr_auth BOOLEAN;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Los intentos de control de calidad no se eliminan.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO s FROM "ProductionStationSession" WHERE "id" = NEW."sessionId";
    IF s."batchId" <> NEW."batchId" OR s."operatorUserId" <> NEW."operatorUserId" OR s."closedAt" IS NOT NULL
       OR s."expiresAt" <= now() OR NEW."simulated" <> (s."method" = 'SIMULATED') THEN
      RAISE EXCEPTION 'Sesión de producción inválida, cerrada o vencida para este intento.';
    END IF;
    IF NEW."unitId" IS NOT NULL THEN
      SELECT * INTO u FROM "ProductUnit" WHERE "id" = NEW."unitId";
      IF u."batchId" <> NEW."batchId" OR u."serial" <> NEW."serial" THEN
        RAISE EXCEPTION 'La unidad no pertenece al lote de la sesión.';
      END IF;
    END IF;
    IF NEW."grantId" IS NOT NULL THEN
      SELECT * INTO g FROM "ProductQcReprocessGrant" WHERE "id" = NEW."grantId";
      IF g."unitId" IS DISTINCT FROM NEW."unitId" OR g."kind" <> NEW."kind" OR g."expiresAt" <= now() THEN
        RAISE EXCEPTION 'Autorización de reproceso inválida, de otra unidad o vencida.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  -- UPDATE
  -- Única excepción: la caché de idempotencia ("lastResponse" + clave "lastRequestId" + huella de parámetros
  -- "lastRequestSha256"). No es evidencia: ningún trigger ni transición la consulta. Aun así:
  --  · la respuesta guardada debe coincidir con el intento (id, seq, paso, resultado, simulación): no puede contar otro resultado;
  --  · en un intento cerrado la clave y la huella no cambian, y la respuesta se fija UNA sola vez (la del cierre).
  IF (to_jsonb(NEW) - 'lastResponse' - 'lastRequestId' - 'lastRequestSha256')
     = (to_jsonb(OLD) - 'lastResponse' - 'lastRequestId' - 'lastRequestSha256') THEN
    IF NEW."lastResponse" IS NULL
       OR (NEW."lastResponse"->>'attemptId') IS DISTINCT FROM NEW."id"
       OR (NEW."lastResponse"->>'seq') IS DISTINCT FROM NEW."seq"::text
       OR (NEW."lastResponse"->>'step') IS DISTINCT FROM NEW."step"::text
       OR (NEW."lastResponse"->>'result') IS DISTINCT FROM NEW."result"::text
       OR (NEW."lastResponse"->>'simulated') IS DISTINCT FROM NEW."simulated"::text THEN
      RAISE EXCEPTION 'Caché de idempotencia inconsistente con el intento.';
    END IF;
    IF OLD."closedAt" IS NOT NULL THEN
      IF (NEW."lastRequestId", NEW."lastRequestSha256") IS DISTINCT FROM (OLD."lastRequestId", OLD."lastRequestSha256") THEN
        RAISE EXCEPTION 'Un intento cerrado es inmutable (clave de idempotencia).';
      END IF;
      IF (OLD."lastResponse"->>'seq') IS NOT DISTINCT FROM OLD."seq"::text THEN
        RAISE EXCEPTION 'Un intento cerrado es inmutable (respuesta ya fijada).';
      END IF;
    ELSIF NEW."lastRequestId" IS DISTINCT FROM OLD."lastRequestId" AND NEW."lastRequestSha256" IS NULL THEN
      RAISE EXCEPTION 'Clave de idempotencia sin huella de parámetros.';
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."closedAt" IS NOT NULL THEN
    RAISE EXCEPTION 'Un intento cerrado es inmutable.';
  END IF;
  IF (NEW."id", NEW."sessionId", NEW."batchId", NEW."unitId", NEW."operatorUserId", NEW."simulated", NEW."kind", NEW."grantId",
      NEW."attemptNo", NEW."qrClass", NEW."qrCode", NEW."qrSha256", NEW."skuId", NEW."skuCode", NEW."serial", NEW."expectedUrl", NEW."startedAt")
     IS DISTINCT FROM
     (OLD."id", OLD."sessionId", OLD."batchId", OLD."unitId", OLD."operatorUserId", OLD."simulated", OLD."kind", OLD."grantId",
      OLD."attemptNo", OLD."qrClass", OLD."qrCode", OLD."qrSha256", OLD."skuId", OLD."skuCode", OLD."serial", OLD."expectedUrl", OLD."startedAt") THEN
    RAISE EXCEPTION 'La identidad de un intento es inmutable.';
  END IF;
  IF NEW."seq" <= OLD."seq" THEN
    RAISE EXCEPTION 'Secuencia de intento no válida (acción antigua o repetida).';
  END IF;
  IF NEW."result" = 'APPROVED' THEN
    IF NEW."unitId" IS NULL THEN
      RAISE EXCEPTION 'Aprobación sin unidad.';
    END IF;
    SELECT * INTO pre FROM "ProductQcEvent" WHERE "attemptId" = NEW."id" AND "type" = 'PRE_READ' AND "ok" ORDER BY "seq" DESC LIMIT 1;
    SELECT "seq" INTO rem_seq FROM "ProductQcEvent" WHERE "attemptId" = NEW."id" AND "type" = 'REMOVAL' ORDER BY "seq" DESC LIMIT 1;
    SELECT * INTO post FROM "ProductQcEvent" WHERE "attemptId" = NEW."id" AND "type" = 'POST_READ' ORDER BY "seq" DESC LIMIT 1;
    wr_auth := EXISTS (SELECT 1 FROM "ProductQcEvent" WHERE "attemptId" = NEW."id" AND "type" = 'WRITE_AUTHORIZED');
    SELECT "seq" INTO wr_seq FROM "ProductQcEvent" WHERE "attemptId" = NEW."id" AND "type" = 'WRITE_RESULT' AND "ok" ORDER BY "seq" DESC LIMIT 1;
    IF pre."id" IS NULL OR rem_seq IS NULL OR post."id" IS NULL OR NOT post."ok"
       OR rem_seq < pre."seq" OR post."seq" < rem_seq
       OR (wr_auth AND (wr_seq IS NULL OR wr_seq > rem_seq OR wr_seq < pre."seq"))
       OR pre."uid" IS NULL OR post."uid" IS NULL OR pre."uid" <> post."uid" OR pre."uid" IS DISTINCT FROM NEW."preUid"
       OR post."recordCount" <> 1 OR post."recordType" <> 'url'
       OR post."contentSha256" <> encode(sha256(convert_to(NEW."expectedUrl", 'UTF8')), 'hex') THEN
      RAISE EXCEPTION 'Aprobación rechazada: falta evidencia completa del intento (lectura previa, retiro, lectura posterior, UID y URL).';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductQcAttempt_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductQcAttempt"
FOR EACH ROW EXECUTE FUNCTION product_qc_attempt_guard();

-- ─── Evento: solo se agrega, a intentos abiertos, con secuencia consecutiva ──────────────────────────────
CREATE FUNCTION product_qc_event_guard() RETURNS trigger AS $$
DECLARE open_attempt BOOLEAN; last_seq INTEGER;
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Los eventos de control de calidad no se modifican ni se eliminan.';
  END IF;
  SELECT "closedAt" IS NULL INTO open_attempt FROM "ProductQcAttempt" WHERE "id" = NEW."attemptId";
  IF open_attempt IS NOT TRUE THEN
    RAISE EXCEPTION 'El intento ya está cerrado: no admite eventos.';
  END IF;
  SELECT coalesce(max("seq"), 0) INTO last_seq FROM "ProductQcEvent" WHERE "attemptId" = NEW."attemptId";
  IF NEW."seq" <> last_seq + 1 THEN
    RAISE EXCEPTION 'Secuencia de eventos no consecutiva.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductQcEvent_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductQcEvent"
FOR EACH ROW EXECUTE FUNCTION product_qc_event_guard();

-- ─── ProductUnit: grafo de estados, intento actual real y UID no reasignable ─────────────────────────────
CREATE FUNCTION product_unit_qc_guard() RETURNS trigger AS $$
DECLARE a "ProductQcAttempt"%ROWTYPE; latest INTEGER; ok_edge BOOLEAN;
BEGIN
  IF OLD."chipUid" IS NOT NULL AND NEW."chipUid" IS DISTINCT FROM OLD."chipUid" THEN
    RAISE EXCEPTION 'El UID asociado a una unidad no se reasigna ni se libera.';
  END IF;
  IF NEW."productionStatus" = OLD."productionStatus" THEN
    IF NEW."qcAttemptId" IS DISTINCT FROM OLD."qcAttemptId" OR NEW."chipUid" IS DISTINCT FROM OLD."chipUid" THEN
      RAISE EXCEPTION 'El intento y el UID de una unidad solo cambian junto con su estado de producción.';
    END IF;
    RETURN NEW;
  END IF;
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
CREATE TRIGGER "ProductUnit_qc_guard" BEFORE UPDATE OF "productionStatus", "chipUid", "qcAttemptId" ON "ProductUnit"
FOR EACH ROW EXECUTE FUNCTION product_unit_qc_guard();
