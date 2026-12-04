CREATE TABLE "DmcUvSnapshot" (
    "id" INTEGER NOT NULL CHECK ("id" = 1),
    "stations" JSONB NOT NULL,
    "attemptedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DmcUvSnapshot_pkey" PRIMARY KEY ("id")
);
