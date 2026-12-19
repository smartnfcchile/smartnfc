-- SmartNFC Core · P3c.1 — evidencia de cada lectura NFC de la conciliación (hallazgo físico del 17-12-2026, unidad 0005).
-- ADITIVA: 3 columnas opcionales sin valor por defecto (no reescriben la tabla; los eventos existentes quedan intactos,
-- con NULL). El trigger product_reconcile_event_guard (solo INSERT) no cambia. Nunca se guardan códigos privados:
-- el contenido de un chip es la URL pública de la chapita y se registra solo su huella SHA-256.
-- Rollback (SOLO bases desechables): ALTER TABLE "ProductReconcileEvent" DROP CONSTRAINT "ProductReconcileEvent_read_evidence",
--   DROP COLUMN "recordCount", DROP COLUMN "recordType", DROP COLUMN "contentSha256";
SET lock_timeout = '5s';

ALTER TABLE "ProductReconcileEvent" ADD COLUMN "recordCount" INTEGER,
ADD COLUMN "recordType" VARCHAR(32),
ADD COLUMN "contentSha256" CHAR(64);

ALTER TABLE "ProductReconcileEvent" ADD CONSTRAINT "ProductReconcileEvent_read_evidence" CHECK (
  ("recordCount" IS NULL OR "recordCount" BETWEEN 0 AND 64)
  AND ("contentSha256" IS NULL OR "contentSha256" ~ '^[0-9a-f]{64}$'));
