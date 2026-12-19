-- SmartNFC Core · E1.4 — registro de claves de tarjetas de PRODUCCIÓN autorizadas (solo huella pública).
-- ADITIVA: un enum y una tabla nuevos; no modifica tablas ni datos existentes. Nunca guarda la clave, los respaldos ni
-- sus contraseñas: solo el keyId (16 hex), datos de la ceremonia y huellas SHA-256 de archivos.
-- Una fila no se elimina ni se edita; solo puede pasar UNA vez de AUTHORIZED a REVOKED, con motivo, autor y fecha.
-- Rollback (SOLO bases desechables): DROP TRIGGER "ActivationCardKeyAuthorization_guard" ON "ActivationCardKeyAuthorization";
--   DROP FUNCTION activation_card_key_authorization_guard(); DROP TABLE "ActivationCardKeyAuthorization";
--   DROP TYPE "ActivationCardKeyStatus";
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ActivationCardKeyStatus" AS ENUM ('AUTHORIZED', 'REVOKED');

-- CreateTable
CREATE TABLE "ActivationCardKeyAuthorization" (
    "id" TEXT NOT NULL,
    "keyId" CHAR(16) NOT NULL,
    "purpose" "ActivationCardKeyPurpose" NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "keyCreatedAt" TIMESTAMP(3) NOT NULL,
    "registrationSha256" CHAR(64) NOT NULL,
    "backup1Sha256" CHAR(64) NOT NULL,
    "backup2Sha256" CHAR(64) NOT NULL,
    "ceremonyResponsible" VARCHAR(80) NOT NULL,
    "ceremonyWitness" VARCHAR(80),
    "toolBuildSha256" CHAR(64) NOT NULL,
    "status" "ActivationCardKeyStatus" NOT NULL DEFAULT 'AUTHORIZED',
    "authorizedByUserId" TEXT NOT NULL,
    "authorizedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedByUserId" TEXT,
    "revokedAt" TIMESTAMP(3),
    "revokeReason" VARCHAR(300),

    CONSTRAINT "ActivationCardKeyAuthorization_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ActivationCardKeyAuthorization_production_only" CHECK ("purpose" = 'PRODUCTION'),
    CONSTRAINT "ActivationCardKeyAuthorization_hex" CHECK ("keyId" ~ '^[0-9a-f]{16}$' AND "registrationSha256" ~ '^[0-9a-f]{64}$'
      AND "backup1Sha256" ~ '^[0-9a-f]{64}$' AND "backup2Sha256" ~ '^[0-9a-f]{64}$' AND "toolBuildSha256" ~ '^[0-9a-f]{64}$'),
    CONSTRAINT "ActivationCardKeyAuthorization_two_backups" CHECK ("backup1Sha256" <> "backup2Sha256"),
    CONSTRAINT "ActivationCardKeyAuthorization_label_nonempty" CHECK (length(btrim("label")) > 0 AND length(btrim("ceremonyResponsible")) > 0),
    CONSTRAINT "ActivationCardKeyAuthorization_revocation" CHECK (
      ("status" = 'AUTHORIZED' AND "revokedByUserId" IS NULL AND "revokedAt" IS NULL AND "revokeReason" IS NULL) OR
      ("status" = 'REVOKED' AND "revokedByUserId" IS NOT NULL AND "revokedAt" IS NOT NULL AND length(btrim(coalesce("revokeReason", ''))) >= 10))
);

-- CreateIndex
CREATE UNIQUE INDEX "ActivationCardKeyAuthorization_keyId_key" ON "ActivationCardKeyAuthorization"("keyId");
CREATE UNIQUE INDEX "ActivationCardKeyAuthorization_registrationSha256_key" ON "ActivationCardKeyAuthorization"("registrationSha256");
CREATE INDEX "ActivationCardKeyAuthorization_status_idx" ON "ActivationCardKeyAuthorization"("status");

-- Sin eliminación; datos inmutables; solo AUTHORIZED -> REVOKED (una vez).
CREATE FUNCTION activation_card_key_authorization_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Las autorizaciones de claves de tarjetas no se eliminan: se revocan.';
  END IF;
  IF (NEW."id", NEW."keyId", NEW."purpose", NEW."label", NEW."keyCreatedAt", NEW."registrationSha256", NEW."backup1Sha256",
      NEW."backup2Sha256", NEW."ceremonyResponsible", NEW."ceremonyWitness", NEW."toolBuildSha256", NEW."authorizedByUserId", NEW."authorizedAt")
     IS DISTINCT FROM
     (OLD."id", OLD."keyId", OLD."purpose", OLD."label", OLD."keyCreatedAt", OLD."registrationSha256", OLD."backup1Sha256",
      OLD."backup2Sha256", OLD."ceremonyResponsible", OLD."ceremonyWitness", OLD."toolBuildSha256", OLD."authorizedByUserId", OLD."authorizedAt") THEN
    RAISE EXCEPTION 'Los datos de una clave autorizada son inmutables.';
  END IF;
  IF OLD."status" = 'REVOKED' THEN
    RAISE EXCEPTION 'Una clave revocada no se reactiva ni se modifica.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "ActivationCardKeyAuthorization_guard" BEFORE UPDATE OR DELETE ON "ActivationCardKeyAuthorization"
FOR EACH ROW EXECUTE FUNCTION activation_card_key_authorization_guard();
