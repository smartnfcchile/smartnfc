-- SmartNFC Core · P3c — estado de producción CONCILIADA (chapita + chip aprobado + tarjeta de activación vigente).
-- Migración SEPARADA a propósito (igual que P3b): un valor agregado con ADD VALUE no puede usarse en la misma
-- transacción; la migración siguiente (CHECK y triggers que lo nombran) se ejecuta después, ya confirmado.
-- ADITIVA: no cambia ninguna fila. Rollback: PostgreSQL no elimina valores de enum; sin uso es inerte.
ALTER TYPE "ProductUnitProductionStatus" ADD VALUE IF NOT EXISTS 'RECONCILED';
