-- SmartNFC Core · E1.5 — material de REFERENCIA de los ocho SKU Pet (decisión del propietario, 18-12-2026):
-- estándar = impresión 3D; premium = acrílico. Solo datos: no cambia el esquema ni confirma ningún SKU.
-- Conservadora e idempotente: no toca fichas confirmadas ni un material ya definido por el Superadmin.
-- Rollback (SOLO bases desechables): UPDATE "ProductSku" SET "material" = NULL WHERE "id" LIKE 'sku_pet_%' AND "specStatus" = 'REFERENCE';
SET lock_timeout = '5s';

UPDATE "ProductSku" SET "material" = 'Impresión 3D', "updatedAt" = CURRENT_TIMESTAMP
WHERE "sku" IN ('PET-STD-PM', 'PET-STD-PH', 'PET-STD-GM', 'PET-STD-GH') AND "specStatus" = 'REFERENCE' AND "material" IS NULL;

UPDATE "ProductSku" SET "material" = 'Acrílico', "updatedAt" = CURRENT_TIMESTAMP
WHERE "sku" IN ('PET-PRE-PM', 'PET-PRE-PH', 'PET-PRE-GM', 'PET-PRE-GH') AND "specStatus" = 'REFERENCE' AND "material" IS NULL;
