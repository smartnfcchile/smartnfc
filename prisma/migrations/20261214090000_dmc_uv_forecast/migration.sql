-- Additive: new single-row table for the official daily DMC UV forecast.
-- DmcUvSnapshot (observed readings) is not modified. Rollback: DROP TABLE "DmcUvForecast".
CREATE TABLE "DmcUvForecast" (
    "id" INTEGER NOT NULL CHECK ("id" = 1),
    "forecast" JSONB NOT NULL,
    "attemptedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DmcUvForecast_pkey" PRIMARY KEY ("id")
);
