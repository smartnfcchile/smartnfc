-- SmartNFC Core · E1.2 — asistente de creación de lotes comerciales: registro inmutable de cada solicitud de creación.
-- ADITIVA: una tabla nueva; no modifica tablas ni datos existentes. La clave única de solicitud impide crear dos lotes
-- ante doble clic, interrupciones o reintentos. Nunca contiene códigos privados: solo la huella SHA-256 del archivo
-- privado entregado, para verificar un archivo recuperado tras una interrupción sin volver a generarlo.
-- Rollback (SOLO bases desechables): DROP TRIGGER "ProductionBatchCreation_guard" ON "ProductionBatchCreation";
--   DROP FUNCTION production_batch_creation_guard(); DROP TABLE "ProductionBatchCreation";
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "ProductionBatchCreation" (
    "id" TEXT NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestSha256" CHAR(64) NOT NULL,
    "privateFileSha256" CHAR(64) NOT NULL,
    "productionBatchId" TEXT NOT NULL,
    "line" "ProductLine" NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "notes" VARCHAR(500),
    "plan" JSONB NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionBatchCreation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductionBatchCreation_sha_hex" CHECK ("requestSha256" ~ '^[0-9a-f]{64}$' AND "privateFileSha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ProductionBatchCreation_label_nonempty" CHECK (length(btrim("label")) > 0),
    CONSTRAINT "ProductionBatchCreation_plan_array" CHECK (jsonb_typeof("plan") = 'array' AND jsonb_array_length("plan") > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatchCreation_requestKey_key" ON "ProductionBatchCreation"("requestKey");

-- CreateIndex
CREATE UNIQUE INDEX "ProductionBatchCreation_productionBatchId_key" ON "ProductionBatchCreation"("productionBatchId");

-- AddForeignKey
ALTER TABLE "ProductionBatchCreation" ADD CONSTRAINT "ProductionBatchCreation_productionBatchId_fkey" FOREIGN KEY ("productionBatchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Inmutable: la solicitud registrada es evidencia de auditoría.
CREATE FUNCTION production_batch_creation_guard() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Las solicitudes de creación de lotes no se modifican ni se eliminan.';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "ProductionBatchCreation_guard" BEFORE UPDATE OR DELETE ON "ProductionBatchCreation"
FOR EACH ROW EXECUTE FUNCTION production_batch_creation_guard();
