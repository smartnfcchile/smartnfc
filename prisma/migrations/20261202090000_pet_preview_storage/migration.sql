-- Etapa 9.2 (A1, A2): almacenamiento exclusivo del Preview de laboratorio SmartNFC Pet, en su propia base.
-- Aditiva. Las tablas solo se usan cuando la base Pet está verificada (host, nombre y marcador); nunca en producción.
CREATE TABLE "PetPhotoObject" (
    "key" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "size" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PetPhotoObject_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "LabOutboxMessage" (
    "id" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "html" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LabOutboxMessage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "LabOutboxMessage_expiresAt_idx" ON "LabOutboxMessage"("expiresAt");
