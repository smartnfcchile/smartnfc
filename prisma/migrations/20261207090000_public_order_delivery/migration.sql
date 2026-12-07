-- D1 · Despacho y total definitivo de pedidos públicos: configuración de entrega y columnas de cotización/aceptación.
-- ADITIVA: una tabla nueva y columnas nuevas (opcionales o con valor por defecto). Solo PostgreSQL desechable; NO aplicar en Neon sin autorización.
-- AlterTable
ALTER TABLE "PublicOrder" ADD COLUMN     "deliveryCarrier" TEXT,
ADD COLUMN     "deliveryDetails" JSONB,
ADD COLUMN     "quoteExpiresAt" TIMESTAMP(3),
ADD COLUMN     "reviewExpiresAt" TIMESTAMP(3),
ADD COLUMN     "reviewNonce" TEXT,
ADD COLUMN     "shippingQuotedAt" TIMESTAMP(3),
ADD COLUMN     "shippingQuotedById" TEXT,
ADD COLUMN     "totalAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "totalAcceptedClp" INTEGER,
ADD COLUMN     "totalAcceptedVersion" INTEGER,
ADD COLUMN     "totalVersion" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "CommerceDeliverySetting" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "pickupEnabled" BOOLEAN NOT NULL DEFAULT false,
    "pickupAddress" TEXT,
    "pickupHours" TEXT,
    "localEnabled" BOOLEAN NOT NULL DEFAULT false,
    "localCostClp" INTEGER,
    "localCommunes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "localLeadTime" TEXT,
    "nationalEnabled" BOOLEAN NOT NULL DEFAULT false,
    "quoteValidityDays" INTEGER NOT NULL DEFAULT 7,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommerceDeliverySetting_pkey" PRIMARY KEY ("id")
);
