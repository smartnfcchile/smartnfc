-- SmartNFC Core · E1.7 — entrega al proveedor y verificación física de las unidades de una orden cancelada.
-- ADITIVA: columnas opcionales, una tabla nueva y funciones de E1.7 reemplazadas. No modifica datos.
-- Regla: si los archivos de una orden ya se entregaron, cancelarla NO libera sus unidades. Cada unidad sigue retenida hasta que
-- una verificación física registrada acredite que su pieza no existe.
-- Rollback (SOLO bases desechables): eliminar las tablas de E1.7 (ver 20261220090000) y "ProductionOrderPhysicalCheck".
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "ProductionOrder" ADD COLUMN "handedOffAt" TIMESTAMP(3), ADD COLUMN "handedOffByUserId" TEXT;
ALTER TABLE "ProductionOrder" ADD CONSTRAINT "ProductionOrder_handoff" CHECK (("handedOffAt" IS NULL) = ("handedOffByUserId" IS NULL));

-- CreateTable
CREATE TABLE "ProductionOrderPhysicalCheck" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "serials" TEXT NOT NULL,
    "detail" VARCHAR(500) NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProductionOrderPhysicalCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ProductionOrderPhysicalCheck_detail" CHECK (length(btrim("detail")) >= 10 AND length("serials") > 0)
);
CREATE INDEX "ProductionOrderPhysicalCheck_orderId_idx" ON "ProductionOrderPhysicalCheck"("orderId");
ALTER TABLE "ProductionOrderPhysicalCheck" ADD CONSTRAINT "ProductionOrderPhysicalCheck_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "ProductionOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "ProductionOrderUnit" ADD COLUMN "physicalCheckId" TEXT;
CREATE INDEX "ProductionOrderUnit_physicalCheckId_idx" ON "ProductionOrderUnit"("physicalCheckId");
ALTER TABLE "ProductionOrderUnit" ADD CONSTRAINT "ProductionOrderUnit_physicalCheckId_fkey" FOREIGN KEY ("physicalCheckId") REFERENCES "ProductionOrderPhysicalCheck"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Una unidad con verificación de ausencia ya no está comprometida.
ALTER TABLE "ProductionOrderUnit" ADD CONSTRAINT "ProductionOrderUnit_check_releases" CHECK ("physicalCheckId" IS NULL OR "committedUnitId" IS NULL);

-- Orden: inmutable salvo registrar UNA vez la entrega (vigente) y cancelar UNA vez.
CREATE OR REPLACE FUNCTION production_order_guard() RETURNS trigger AS $$
DECLARE prev "ProductionOrder"%ROWTYPE; was jsonb; now_ jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las órdenes de fabricación no se eliminan.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'ISSUED' OR NEW."handedOffAt" IS NOT NULL THEN
      RAISE EXCEPTION 'Una orden nueva siempre nace vigente y sin entregar.';
    END IF;
    IF NEW."replacesOrderId" IS NOT NULL THEN
      SELECT * INTO prev FROM "ProductionOrder" WHERE "id" = NEW."replacesOrderId";
      IF prev."status" IS DISTINCT FROM 'CANCELLED' OR prev."productionBatchId" <> NEW."productionBatchId" OR NEW."revision" <> prev."revision" + 1 THEN
        RAISE EXCEPTION 'Solo puede reemplazarse una orden cancelada del mismo lote, con la revisión siguiente.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  was := to_jsonb(OLD); now_ := to_jsonb(NEW);
  IF OLD."status" = 'ISSUED' AND NEW."status" = 'ISSUED' AND OLD."handedOffAt" IS NULL AND NEW."handedOffAt" IS NOT NULL
     AND (now_ - 'handedOffAt' - 'handedOffByUserId') = (was - 'handedOffAt' - 'handedOffByUserId') THEN
    RETURN NEW;
  END IF;
  IF OLD."status" <> 'ISSUED' OR NEW."status" <> 'CANCELLED'
     OR (now_ - 'status' - 'cancelledAt' - 'cancelledByUserId' - 'cancelReason')
        IS DISTINCT FROM (was - 'status' - 'cancelledAt' - 'cancelledByUserId' - 'cancelReason') THEN
    RAISE EXCEPTION 'Una orden emitida es inmutable: solo puede registrarse su entrega y cancelarse una vez.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Verificación física: solo para una orden cancelada que se entregó; inmutable.
CREATE FUNCTION production_order_physical_check_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION 'Las verificaciones físicas no se modifican ni se eliminan.';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM "ProductionOrder" WHERE "id" = NEW."orderId" AND "status" = 'CANCELLED' AND "handedOffAt" IS NOT NULL) THEN
    RAISE EXCEPTION 'La verificación física corresponde a una orden cancelada que ya se había entregado.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ProductionOrderPhysicalCheck_guard" BEFORE INSERT OR UPDATE OR DELETE ON "ProductionOrderPhysicalCheck"
FOR EACH ROW EXECUTE FUNCTION production_order_physical_check_guard();

CREATE OR REPLACE FUNCTION production_order_unit_guard() RETURNS trigger AS $$
DECLARE o "ProductionOrder"%ROWTYPE; u "ProductUnit"%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las unidades de una orden no se eliminan.';
  END IF;
  SELECT * INTO o FROM "ProductionOrder" WHERE "id" = NEW."orderId";
  IF TG_OP = 'INSERT' THEN
    SELECT * INTO u FROM "ProductUnit" WHERE "id" = NEW."unitId";
    IF o."status" IS DISTINCT FROM 'ISSUED' OR NEW."committedUnitId" IS DISTINCT FROM NEW."unitId" OR NEW."physicalCheckId" IS NOT NULL THEN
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
  IF o."handedOffAt" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "ProductionOrderPhysicalCheck" c WHERE c."id" = NEW."physicalCheckId" AND c."orderId" = o."id") THEN
    RAISE EXCEPTION 'La orden ya se había entregado al proveedor: la unidad % sigue retenida hasta verificar su situación física.', NEW."serial";
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION production_order_complete() RETURNS trigger AS $$
DECLARE o "ProductionOrder"%ROWTYPE; total INTEGER; committed INTEGER;
BEGIN
  SELECT * INTO o FROM "ProductionOrder" WHERE "id" = NEW."id";
  SELECT count(*), count("committedUnitId") INTO total, committed FROM "ProductionOrderUnit" WHERE "orderId" = o."id";
  IF total <> o."totalUnits" OR (o."status" = 'ISSUED' AND committed <> total) OR (o."status" = 'CANCELLED' AND o."handedOffAt" IS NULL AND committed <> 0) THEN
    RAISE EXCEPTION 'Orden % incompleta: % de % unidades, % comprometidas.', o."orderRef", total, o."totalUnits", committed;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
