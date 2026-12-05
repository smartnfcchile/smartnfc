-- C3b.1 · Metadatos de la versión de producción de imágenes de pedidos (pesos, dimensiones, resolución, ahorro).
-- ADITIVA: solo columnas nuevas (opcionales o con valor por defecto) y un índice. Solo PostgreSQL desechable; NO aplicar en Neon sin autorización.
-- AlterTable
ALTER TABLE "PublicOrderAsset" ADD COLUMN     "effectiveDpi" INTEGER,
ADD COLUMN     "expectedSha256" TEXT,
ADD COLUMN     "lowResolution" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "minWidth" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "originalBytes" INTEGER,
ADD COLUMN     "originalHeight" INTEGER,
ADD COLUMN     "originalWidth" INTEGER,
ADD COLUMN     "printWidthMm" DOUBLE PRECISION NOT NULL DEFAULT 0,
ADD COLUMN     "resolutionAcceptedAt" TIMESTAMP(3),
ADD COLUMN     "resolutionAcceptedById" TEXT,
ADD COLUMN     "storedHeight" INTEGER,
ADD COLUMN     "storedWidth" INTEGER,
ADD COLUMN     "targetWidth" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "variant" TEXT;

-- CreateIndex
CREATE INDEX "PublicOrderAsset_orderId_expectedSha256_idx" ON "PublicOrderAsset"("orderId", "expectedSha256");

