-- SmartNFC Core · P3b — estados de programación y control de calidad de la unidad física.
-- Migración SEPARADA a propósito: PostgreSQL no permite USAR un valor de enum agregado con ADD VALUE dentro de la
-- misma transacción en que se agrega ("unsafe use of new value"). La migración siguiente (tablas, CHECK y triggers
-- que nombran estos valores) se ejecuta después, ya confirmados.
-- ADITIVA: no cambia ninguna fila; todas las unidades existentes siguen en REGISTERED. ADD VALUE no reescribe la tabla.
-- Rollback: PostgreSQL no elimina valores de un enum; mientras no se usen son inertes (ver docs/CORE_P3B_PROGRAMMING_STATION.md).
ALTER TYPE "ProductUnitProductionStatus" ADD VALUE IF NOT EXISTS 'PROGRAMMING';
ALTER TYPE "ProductUnitProductionStatus" ADD VALUE IF NOT EXISTS 'PROGRAMMED';
ALTER TYPE "ProductUnitProductionStatus" ADD VALUE IF NOT EXISTS 'QC_APPROVED';
ALTER TYPE "ProductUnitProductionStatus" ADD VALUE IF NOT EXISTS 'QC_REVIEW';
ALTER TYPE "ProductUnitProductionStatus" ADD VALUE IF NOT EXISTS 'QC_REJECTED';
