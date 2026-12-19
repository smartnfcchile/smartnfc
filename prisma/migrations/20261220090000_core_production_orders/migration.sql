-- SmartNFC Core · E1.7 — órdenes de fabricación persistentes.
-- ADITIVA: un tipo y dos tablas nuevas, más un trigger sobre ProductUnit que solo actúa cuando la unidad está comprometida
-- en una orden vigente. No modifica datos existentes. Solo datos públicos: nunca códigos privados de activación.
-- Rollback (SOLO bases desechables): DROP TRIGGER "ProductUnit_order_commitment" ON "ProductUnit";
--   DROP TABLE "ProductionOrderUnit", "ProductionOrder"; DROP TYPE "ProductionOrderStatus";
--   DROP FUNCTION production_order_guard(), production_order_unit_guard(), production_order_units_limit(),
--     production_order_complete(), product_unit_order_commitment();
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ProductionOrderStatus" AS ENUM ('ISSUED', 'CANCELLED');

-- CreateTable
CREATE TABLE "ProductionOrder" (
    "id" TEXT NOT NULL,
    "orderRef" VARCHAR(100) NOT NULL,
    "requestKey" UUID NOT NULL,
    "requestSha256" CHAR(64) NOT NULL,
    "productionBatchId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "replacesOrderId" TEXT,
    "status" "ProductionOrderStatus" NOT NULL DEFAULT 'ISSUED',
    "demo" BOOLEAN NOT NULL,
    "supplier" VARCHAR(80) NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "issuedByUserId" TEXT NOT NULL,
    "totalUnits" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "orderText" TEXT NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelledByUserId" TEXT,
    "cancelReason" VARCHAR(500),

    CONSTRAINT "ProductionOrder_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductionOrder_sha_hex" CHECK ("requestSha256" ~ '^[0-9a-f]{64}$' AND "sha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ProductionOrder_values" CHECK ("totalUnits" > 0 AND "revision" BETWEEN 1 AND 99 AND length(btrim("supplier")) > 0),
    CONSTRAINT "ProductionOrder_replacement" CHECK (("replacesOrderId" IS NULL) = ("revision" = 1) AND "replacesOrderId" IS DISTINCT FROM "id"),
    CONSTRAINT "ProductionOrder_cancellation" CHECK (
      ("status" = 'ISSUED' AND "cancelledAt" IS NULL AND "cancelledByUserId" IS NULL AND "cancelReason" IS NULL)
      OR ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "cancelledByUserId" IS NOT NULL AND length(btrim(coalesce("cancelReason", ''))) >= 10)),
    -- Última barrera: el archivo privado de un lote nunca puede guardarse como orden.
    CONSTRAINT "ProductionOrder_public_only" CHECK ("orderText" !~* 'codigo_privado|activationcode')
);

-- CreateTable
CREATE TABLE "ProductionOrderUnit" (
    "orderId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "serial" INTEGER NOT NULL,
    "skuId" TEXT NOT NULL,
    "committedUnitId" TEXT,

    CONSTRAINT "ProductionOrderUnit_pkey" PRIMARY KEY ("orderId","unitId"),
    CONSTRAINT "ProductionOrderUnit_commitment" CHECK ("committedUnitId" IS NULL OR "committedUnitId" = "unitId")
);

-- CreateIndex
CREATE UNIQUE INDEX "ProductionOrder_orderRef_key" ON "ProductionOrder"("orderRef");
CREATE UNIQUE INDEX "ProductionOrder_requestKey_key" ON "ProductionOrder"("requestKey");
CREATE UNIQUE INDEX "ProductionOrder_sha256_key" ON "ProductionOrder"("sha256");
CREATE INDEX "ProductionOrder_productionBatchId_issuedAt_idx" ON "ProductionOrder"("productionBatchId", "issuedAt");
CREATE INDEX "ProductionOrder_replacesOrderId_idx" ON "ProductionOrder"("replacesOrderId");
-- Una unidad no puede estar en dos órdenes vigentes.
CREATE UNIQUE INDEX "ProductionOrderUnit_committedUnitId_key" ON "ProductionOrderUnit"("committedUnitId");
CREATE INDEX "ProductionOrderUnit_unitId_idx" ON "ProductionOrderUnit"("unitId");
CREATE INDEX "ProductionOrderUnit_skuId_idx" ON "ProductionOrderUnit"("skuId");

-- AddForeignKey
ALTER TABLE "ProductionOrder" ADD CONSTRAINT "ProductionOrder_productionBatchId_fkey" FOREIGN KEY ("productionBatchId") REFERENCES "ProductionBatch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionOrder" ADD CONSTRAINT "ProductionOrder_replacesOrderId_fkey" FOREIGN KEY ("replacesOrderId") REFERENCES "ProductionOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionOrderUnit" ADD CONSTRAINT "ProductionOrderUnit_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ProductionOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionOrderUnit" ADD CONSTRAINT "ProductionOrderUnit_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "ProductUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ProductionOrderUnit" ADD CONSTRAINT "ProductionOrderUnit_skuId_fkey" FOREIGN KEY ("skuId") REFERENCES "ProductSku"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Orden: inmutable; el único cambio posible es ISSUED → CANCELLED ──────────────────────────────────────
CREATE FUNCTION production_order_guard() RETURNS trigger AS $$
DECLARE prev "ProductionOrder"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las órdenes de fabricación no se eliminan.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ISSUED' THEN
      RAISE EXCEPTION 'Una orden nueva siempre nace vigente.';
    END IF;
    IF NEW."replacesOrderId" IS NOT NULL THEN
      SELECT * INTO prev FROM "ProductionOrder" WHERE "id" = NEW."replacesOrderId";
      IF prev."status" IS DISTINCT FROM 'CANCELLED' OR prev."productionBatchId" <> NEW."productionBatchId" OR NEW."revision" <> prev."revision" + 1 THEN
        RAISE EXCEPTION 'Solo puede reemplazarse una orden cancelada del mismo lote, con la revisión siguiente.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'ISSUED' OR NEW."status" <> 'CANCELLED'
     OR (to_jsonb(NEW) - 'status' - 'cancelledAt' - 'cancelledByUserId' - 'cancelReason')
        IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'cancelledAt' - 'cancelledByUserId' - 'cancelReason') THEN
    RAISE EXCEPTION 'Una orden emitida es inmutable: solo puede cancelarse una vez.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionOrder_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductionOrder"
FOR EACH ROW EXECUTE FUNCTION production_order_guard();

-- ─── Unidad de la orden: coherente con el lote y el SKU; solo puede liberarse si la orden está cancelada ──
CREATE FUNCTION production_order_unit_guard() RETURNS trigger AS $$
DECLARE o "ProductionOrder"%ROWTYPE; u "ProductUnit"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las unidades de una orden no se eliminan.';
  END IF;
  SELECT * INTO o FROM "ProductionOrder" WHERE "id" = NEW."orderId";
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO u FROM "ProductUnit" WHERE "id" = NEW."unitId";
    IF o."status" IS DISTINCT FROM 'ISSUED' OR NEW."committedUnitId" IS DISTINCT FROM NEW."unitId" THEN
      RAISE EXCEPTION 'Una unidad solo se agrega comprometida y a una orden vigente.';
    END IF;
    IF u."batchId" IS DISTINCT FROM o."productionBatchId" OR u."serial" IS DISTINCT FROM NEW."serial" OR u."skuId" IS DISTINCT FROM NEW."skuId" THEN
      RAISE EXCEPTION 'La unidad no corresponde al lote, número o SKU de la orden.';
    END IF;
    RETURN NEW;
  END IF;
  IF (NEW."orderId", NEW."unitId", NEW."serial", NEW."skuId") IS DISTINCT FROM (OLD."orderId", OLD."unitId", OLD."serial", OLD."skuId")
     OR OLD."committedUnitId" IS NULL OR NEW."committedUnitId" IS NOT NULL OR o."status" <> 'CANCELLED' THEN
    RAISE EXCEPTION 'Las unidades de una orden solo se liberan al cancelarla.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionOrderUnit_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductionOrderUnit"
FOR EACH ROW EXECUTE FUNCTION production_order_unit_guard();

-- Nunca más unidades que las declaradas. Con la comprobación de cierre, impide agregar unidades a una orden ya emitida.
CREATE FUNCTION production_order_units_limit() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ProductionOrder" o WHERE o."id" IN (SELECT DISTINCT "orderId" FROM inserted)
             AND (SELECT count(*) FROM "ProductionOrderUnit" x WHERE x."orderId" = o."id") > o."totalUnits") THEN
    RAISE EXCEPTION 'La orden no admite más unidades que las emitidas.';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionOrderUnit_limit" AFTER INSERT ON "ProductionOrderUnit"
REFERENCING NEW TABLE AS inserted FOR EACH STATEMENT EXECUTE FUNCTION production_order_units_limit();

-- Al confirmar la transacción: todas las unidades declaradas, comprometidas si está vigente y liberadas si se canceló.
CREATE FUNCTION production_order_complete() RETURNS trigger AS $$
DECLARE o "ProductionOrder"%ROWTYPE; total INTEGER; committed INTEGER;
BEGIN
  SELECT * INTO o FROM "ProductionOrder" WHERE "id" = NEW."id";
  SELECT count(*), count("committedUnitId") INTO total, committed FROM "ProductionOrderUnit" WHERE "orderId" = o."id";
  IF total <> o."totalUnits" OR committed <> (CASE WHEN o."status" = 'ISSUED' THEN total ELSE 0 END) THEN
    RAISE EXCEPTION 'Orden % incompleta: % de % unidades, % comprometidas.', o."orderRef", total, o."totalUnits", committed;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER "ProductionOrder_complete" AFTER INSERT OR UPDATE ON "ProductionOrder"
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION production_order_complete();

-- El SKU de una unidad comprometida no cambia mientras su orden esté vigente.
CREATE FUNCTION product_unit_order_commitment() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ProductionOrderUnit" WHERE "committedUnitId" = NEW."id") THEN
    RAISE EXCEPTION 'La unidad está comprometida en una orden de fabricación vigente: su SKU no puede cambiar.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductUnit_order_commitment" BEFORE UPDATE OF "skuId" ON "ProductUnit"
FOR EACH ROW WHEN (NEW."skuId" IS DISTINCT FROM OLD."skuId") EXECUTE FUNCTION product_unit_order_commitment();
