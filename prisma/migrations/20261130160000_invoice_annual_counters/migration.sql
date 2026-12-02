BEGIN;
-- Populate the derived year without UPDATEing immutable issued snapshots.
-- Prisma timestamps store UTC without time zone; invoice years use Europe/Berlin.
ALTER TABLE "Invoice" ADD COLUMN "invoiceYear" INTEGER GENERATED ALWAYS AS
 (EXTRACT(YEAR FROM ("issuedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::integer) STORED;
ALTER TABLE "Invoice" ALTER COLUMN "invoiceYear" DROP EXPRESSION;
ALTER TABLE "Invoice" ALTER COLUMN "invoiceYear" SET NOT NULL;
ALTER TABLE "Invoice" ADD CONSTRAINT "Invoice_year_matches_issue_date" CHECK
 ("invoiceYear" = EXTRACT(YEAR FROM ("issuedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Europe/Berlin')::integer);

DROP INDEX "Invoice_companyId_sequenceNumber_key";
CREATE UNIQUE INDEX "Invoice_companyId_invoiceYear_sequenceNumber_key"
 ON "Invoice"("companyId", "invoiceYear", "sequenceNumber");

-- This projection is rebuilt from issued history; existing numbers stay unchanged.
DROP TABLE "InvoiceCounter";
CREATE TABLE "InvoiceCounter" (
 "companyId" TEXT NOT NULL REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
 "invoiceYear" INTEGER NOT NULL CHECK ("invoiceYear" BETWEEN 1 AND 9999),
 "lastNumber" INTEGER NOT NULL CHECK ("lastNumber" > 0),
 CONSTRAINT "InvoiceCounter_pkey" PRIMARY KEY ("companyId", "invoiceYear")
);
INSERT INTO "InvoiceCounter" ("companyId", "invoiceYear", "lastNumber")
 SELECT "companyId", "invoiceYear", MAX("sequenceNumber") FROM "Invoice"
 GROUP BY "companyId", "invoiceYear";
COMMIT;
