-- Etapa 8.4: solicitudes de registro Pet con verificación de correo. Aditiva: no modifica tablas existentes.
CREATE TABLE "PetSignupRequest" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "publicCode" TEXT NOT NULL,
    "activationCodeHash" TEXT NOT NULL,
    "petDraft" JSONB NOT NULL,
    "termsVersion" TEXT NOT NULL,
    "privacyVersion" TEXT NOT NULL,
    "acceptedAt" TIMESTAMP(3) NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PetSignupRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PetSignupRequest_tokenHash_key" ON "PetSignupRequest"("tokenHash");
CREATE INDEX "PetSignupRequest_email_idx" ON "PetSignupRequest"("email");
CREATE INDEX "PetSignupRequest_expiresAt_idx" ON "PetSignupRequest"("expiresAt");
