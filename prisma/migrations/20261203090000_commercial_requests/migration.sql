-- Entrega B2: solicitudes comerciales de SmartNFC. Aditiva: no modifica tablas existentes ni el CRM `Lead` de clientes.
-- NO ejecutada: requiere autorización expresa y una base desechable para validarla.
CREATE TYPE "CommercialLine" AS ENUM ('PERSONAS', 'MASCOTAS', 'LOCALES', 'EMPRESAS', 'SOLUCIONES');
CREATE TYPE "CommercialRequestType" AS ENUM ('PURCHASE', 'QUOTE', 'DEMO', 'WHOLESALE', 'CUSTOM_PROJECT');
CREATE TYPE "CommercialRequestStatus" AS ENUM ('NEW', 'IN_REVIEW', 'CONTACTED', 'QUOTE_SENT', 'NEGOTIATION', 'WON', 'LOST', 'ARCHIVED');

CREATE TABLE "CommercialRequest" (
    "id" TEXT NOT NULL,
    "folio" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "line" "CommercialLine" NOT NULL,
    "type" "CommercialRequestType" NOT NULL,
    "product" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "organization" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "location" TEXT,
    "quantity" INTEGER,
    "answers" JSONB NOT NULL,
    "origin" TEXT NOT NULL,
    "status" "CommercialRequestStatus" NOT NULL DEFAULT 'NEW',
    "assignedToUserId" TEXT,
    "consentVersion" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CommercialRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CommercialRequest_folio_key" ON "CommercialRequest"("folio");
CREATE UNIQUE INDEX "CommercialRequest_idempotencyKey_key" ON "CommercialRequest"("idempotencyKey");
CREATE INDEX "CommercialRequest_status_createdAt_idx" ON "CommercialRequest"("status", "createdAt");
CREATE INDEX "CommercialRequest_line_createdAt_idx" ON "CommercialRequest"("line", "createdAt");
CREATE INDEX "CommercialRequest_fingerprint_createdAt_idx" ON "CommercialRequest"("fingerprint", "createdAt");

CREATE TABLE "CommercialRequestEvent" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" "CommercialRequestStatus",
    "toStatus" "CommercialRequestStatus",
    "actorUserId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommercialRequestEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CommercialRequestEvent_requestId_createdAt_idx" ON "CommercialRequestEvent"("requestId", "createdAt");
ALTER TABLE "CommercialRequestEvent" ADD CONSTRAINT "CommercialRequestEvent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "CommercialRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
