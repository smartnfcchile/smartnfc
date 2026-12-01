-- SmartNFC Pet · C3. Migración exclusivamente aditiva: enfriamiento temporal de activación por chapita
-- (reemplaza el bloqueo permanente por intentos fallidos; la lógica vive en lib/pet/repo.ts).
ALTER TABLE "PetTag" ADD COLUMN "claimLockedUntil" TIMESTAMP(3);
ALTER TABLE "PetTag" ADD COLUMN "claimLockCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PetTag" ADD CONSTRAINT "PetTag_claimLockCount_check" CHECK ("claimLockCount" >= 0);
