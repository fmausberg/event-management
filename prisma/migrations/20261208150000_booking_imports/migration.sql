CREATE TABLE "BookingImport" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "companyId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "platform" "Platform" NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "rowCount" INTEGER NOT NULL,
    "createdCount" INTEGER NOT NULL DEFAULT 0,
    "updatedCount" INTEGER NOT NULL DEFAULT 0,
    "unchangedCount" INTEGER NOT NULL DEFAULT 0,
    "conflictCount" INTEGER NOT NULL DEFAULT 0,
    "rowErrorCount" INTEGER NOT NULL DEFAULT 0,
    "skippedEvents" INTEGER NOT NULL DEFAULT 0,
    "createdEvents" INTEGER NOT NULL DEFAULT 0,
    "linkedEvents" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BookingImport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "BookingImport_number_key" ON "BookingImport"("number");
CREATE INDEX "BookingImport_companyId_createdAt_idx" ON "BookingImport"("companyId", "createdAt");
ALTER TABLE "BookingImport" ADD CONSTRAINT "BookingImport_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BookingImport" ADD CONSTRAINT "BookingImport_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Booking" ADD COLUMN "importData" JSONB, ADD COLUMN "importId" TEXT;
CREATE INDEX "Booking_importId_idx" ON "Booking"("importId");
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_importId_fkey" FOREIGN KEY ("importId") REFERENCES "BookingImport"("id") ON DELETE SET NULL ON UPDATE CASCADE;
