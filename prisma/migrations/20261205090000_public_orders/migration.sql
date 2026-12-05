-- C3a · Pedidos públicos sin pago (compra como invitado, confirmación manual). ADITIVA: solo enums y tablas nuevas;
-- no modifica ni reescribe tablas existentes. Validada solo en PostgreSQL desechable. NO aplicar en Neon sin autorización.
-- CreateEnum
CREATE TYPE "PublicOrderStatus" AS ENUM ('RECEIVED', 'CONFIRMED', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PublicOrderPaymentStatus" AS ENUM ('PENDING', 'PAID', 'REFUNDED');

-- CreateEnum
CREATE TYPE "PublicOrderProductionStatus" AS ENUM ('NOT_STARTED', 'IN_PRODUCTION', 'READY', 'SHIPPED', 'DELIVERED');

-- CreateEnum
CREATE TYPE "PublicOrderDesignReview" AS ENUM ('NOT_REQUIRED', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED');

-- CreateEnum
CREATE TYPE "PublicOrderAssetStatus" AS ENUM ('PENDING', 'RECEIVED');

-- CreateTable
CREATE TABLE "PublicOrderCounter" (
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL,

    CONSTRAINT "PublicOrderCounter_pkey" PRIMARY KEY ("year")
);

-- CreateTable
CREATE TABLE "PublicOrder" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" "PublicOrderStatus" NOT NULL DEFAULT 'RECEIVED',
    "paymentStatus" "PublicOrderPaymentStatus" NOT NULL DEFAULT 'PENDING',
    "productionStatus" "PublicOrderProductionStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "buyerName" TEXT NOT NULL,
    "buyerEmail" TEXT NOT NULL,
    "buyerPhone" TEXT NOT NULL,
    "deliveryMode" TEXT NOT NULL,
    "shippingAddress" JSONB,
    "documentType" TEXT NOT NULL,
    "invoice" JSONB,
    "productsSubtotalClp" INTEGER NOT NULL,
    "discountClp" INTEGER NOT NULL,
    "shippingCostClp" INTEGER,
    "totalClp" INTEGER,
    "pricing" JSONB NOT NULL,
    "fictitious" BOOLEAN NOT NULL DEFAULT true,
    "consentVersion" TEXT NOT NULL,
    "consentAt" TIMESTAMP(3) NOT NULL,
    "retainUntil" TIMESTAMP(3) NOT NULL,
    "uploadTokenHash" TEXT,
    "uploadTokenExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicOrder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicOrderLine" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "lineKey" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unitClp" INTEGER NOT NULL,
    "subtotalClp" INTEGER NOT NULL,
    "discountClp" INTEGER NOT NULL,
    "options" JSONB NOT NULL,
    "design" JSONB,
    "diagnostics" JSONB NOT NULL,
    "designReview" "PublicOrderDesignReview" NOT NULL DEFAULT 'NOT_REQUIRED',
    "designReviewedAt" TIMESTAMP(3),
    "designReviewedById" TEXT,
    "profileCardId" TEXT,

    CONSTRAINT "PublicOrderLine_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicOrderAsset" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "ref" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "PublicOrderAssetStatus" NOT NULL DEFAULT 'PENDING',
    "mimeType" TEXT,
    "bytes" INTEGER,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "sha256" TEXT,
    "storageKey" TEXT,
    "receivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicOrderAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PublicOrderEvent" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "field" TEXT,
    "fromValue" TEXT,
    "toValue" TEXT,
    "actorUserId" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PublicOrderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublicOrder_number_key" ON "PublicOrder"("number");

-- CreateIndex
CREATE UNIQUE INDEX "PublicOrder_idempotencyKey_key" ON "PublicOrder"("idempotencyKey");

-- CreateIndex
CREATE INDEX "PublicOrder_status_createdAt_idx" ON "PublicOrder"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PublicOrder_retainUntil_idx" ON "PublicOrder"("retainUntil");

-- CreateIndex
CREATE INDEX "PublicOrderLine_orderId_position_idx" ON "PublicOrderLine"("orderId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "PublicOrderLine_orderId_lineKey_key" ON "PublicOrderLine"("orderId", "lineKey");

-- CreateIndex
CREATE UNIQUE INDEX "PublicOrderAsset_orderId_ref_key" ON "PublicOrderAsset"("orderId", "ref");

-- CreateIndex
CREATE INDEX "PublicOrderEvent_orderId_createdAt_idx" ON "PublicOrderEvent"("orderId", "createdAt");

-- AddForeignKey
ALTER TABLE "PublicOrderLine" ADD CONSTRAINT "PublicOrderLine_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PublicOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicOrderAsset" ADD CONSTRAINT "PublicOrderAsset_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PublicOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicOrderEvent" ADD CONSTRAINT "PublicOrderEvent_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "PublicOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

