-- Etapa 8.6 (R2): la contraseña se define al confirmar el correo, no al solicitar el registro.
-- Aditiva: passwordHash pasa a ser opcional y se descartan los hashes guardados por solicitudes anteriores
-- (nunca más se usan). Se agrega el rechazo explícito ("No fui yo") y un registro duradero de aceptación legal
-- que sobrevive a la purga de solicitudes temporales.
ALTER TABLE "PetSignupRequest" ALTER COLUMN "passwordHash" DROP NOT NULL;
UPDATE "PetSignupRequest" SET "passwordHash" = NULL WHERE "passwordHash" IS NOT NULL;
ALTER TABLE "PetSignupRequest" ADD COLUMN "rejectedAt" TIMESTAMP(3);

CREATE TABLE "PetLegalAcceptance" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "privacyVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "source" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PetLegalAcceptance_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "PetLegalAcceptance_userId_idx" ON "PetLegalAcceptance"("userId");
