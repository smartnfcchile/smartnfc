-- Entrega B2.2: conservación del registro comercial. Aditiva: solo columnas opcionales y un índice; no reescribe datos.
-- Las solicitudes existentes sin "lastCommercialActivityAt" cuentan su plazo desde "createdAt".
ALTER TABLE "CommercialRequest" ADD COLUMN "lastCommercialActivityAt" TIMESTAMP(3),
ADD COLUMN "retentionHoldReason" TEXT,
ADD COLUMN "retentionHoldAt" TIMESTAMP(3),
ADD COLUMN "anonymizedAt" TIMESTAMP(3);

CREATE INDEX "CommercialRequest_anonymizedAt_status_idx" ON "CommercialRequest"("anonymizedAt", "status");
