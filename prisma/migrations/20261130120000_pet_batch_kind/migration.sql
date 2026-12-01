-- SmartNFC Pet · C4. Migración exclusivamente aditiva: distingue lotes de laboratorio y comerciales.
-- Todos los lotes existentes quedan clasificados como LAB por el valor por defecto (cambio solo de metadatos en PostgreSQL 11+).
CREATE TYPE "PetTagBatchKind" AS ENUM ('LAB', 'COMMERCIAL');
ALTER TABLE "PetTagBatch" ADD COLUMN "kind" "PetTagBatchKind" NOT NULL DEFAULT 'LAB';
