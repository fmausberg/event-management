CREATE TYPE "InvoiceStatus" AS ENUM ('ISSUED');
CREATE TABLE "InvoiceCounter" (
 "companyId" TEXT PRIMARY KEY REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
 "lastNumber" INTEGER NOT NULL CHECK ("lastNumber" > 0)
);
CREATE TABLE "Invoice" (
 "id" TEXT PRIMARY KEY,
 "companyId" TEXT NOT NULL REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
 "bookingId" TEXT NOT NULL UNIQUE REFERENCES "Booking"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
 "invoiceNumber" TEXT NOT NULL,
 "sequenceNumber" INTEGER NOT NULL CHECK ("sequenceNumber" > 0),
 "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
 "issuedAt" TIMESTAMP(3) NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "rendererVersion" INTEGER NOT NULL CHECK ("rendererVersion" = 1),
 "issuerName" TEXT NOT NULL,
 "issuerAddressLine1" TEXT NOT NULL,
 "issuerPostalCode" TEXT NOT NULL,
 "issuerCity" TEXT NOT NULL,
 "issuerCountryCode" TEXT NOT NULL,
 "eventName" TEXT NOT NULL,
 "serviceDescription" TEXT NOT NULL,
 "currency" TEXT NOT NULL,
 "taxCountryCode" TEXT NOT NULL,
 "issuerAddressLine2" TEXT,
 "issuerTaxNumber" TEXT,
 "issuerVatId" TEXT,
 "customerName" TEXT,
 "venueName" TEXT,
 "venueAddressLine1" TEXT,
 "venueAddressLine2" TEXT,
 "venuePostalCode" TEXT,
 "venueCity" TEXT,
 "venueCountryCode" TEXT,
 "issuerIsSmallBusiness" BOOLEAN NOT NULL,
 "serviceBeginsAt" TIMESTAMP(3) NOT NULL,
 "serviceEndsAt" TIMESTAMP(3),
 "taxRate" DECIMAL(7,4) NOT NULL CHECK ("taxRate" BETWEEN 0 AND 100),
 "taxSource" "TaxRuleSource" NOT NULL,
 "quantity" INTEGER NOT NULL,
 "unitPriceMinor" INTEGER NOT NULL,
 "originalAmountMinor" INTEGER NOT NULL,
 "discountAmountMinor" INTEGER NOT NULL,
 "voucherAmountMinor" INTEGER NOT NULL,
 "grossMinor" INTEGER NOT NULL,
 "netMinor" INTEGER NOT NULL,
 "taxMinor" INTEGER NOT NULL,
 "calculationVersion" INTEGER NOT NULL,
 "taxCalculationVersion" INTEGER NOT NULL,
 "stripePaidMinor" INTEGER,
 CONSTRAINT "Invoice_amounts_consistent" CHECK (
 "quantity" > 0 AND "unitPriceMinor" >= 0 AND "discountAmountMinor" >= 0 AND "voucherAmountMinor" >= 0
 AND "grossMinor" BETWEEN 0 AND 25000 AND "netMinor" >= 0 AND "taxMinor" >= 0
 AND "originalAmountMinor"::bigint = "quantity"::bigint * "unitPriceMinor"::bigint
 AND "originalAmountMinor"::bigint = "discountAmountMinor"::bigint + "voucherAmountMinor"::bigint + "grossMinor"::bigint
 AND "grossMinor" = "netMinor" + "taxMinor" AND "currency" = 'EUR'
 AND (("stripePaidMinor" IS NULL AND "grossMinor" = 0) OR ("stripePaidMinor" IS NOT NULL AND "stripePaidMinor" = "grossMinor"))
 AND "calculationVersion" > 0 AND "taxCalculationVersion" = 1
 AND ("taxRate" <> 0 OR "taxMinor" = 0)
 AND ("taxSource" <> 'COMPANY_SMALL_BUSINESS' OR ("taxRate" = 0 AND "taxCountryCode" = 'DE'))
 AND ("serviceEndsAt" IS NULL OR "serviceEndsAt" >= "serviceBeginsAt")
 )
);
CREATE UNIQUE INDEX "Invoice_companyId_invoiceNumber_key" ON "Invoice"("companyId", "invoiceNumber");
CREATE UNIQUE INDEX "Invoice_companyId_sequenceNumber_key" ON "Invoice"("companyId", "sequenceNumber");
CREATE FUNCTION "reject_invoice_mutation"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'Issued invoices are append-only; corrections require a separate document' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER "Invoice_no_update_or_delete" BEFORE UPDATE OR DELETE ON "Invoice"
 FOR EACH ROW EXECUTE FUNCTION "reject_invoice_mutation"();
CREATE TRIGGER "Invoice_no_truncate" BEFORE TRUNCATE ON "Invoice"
 FOR EACH STATEMENT EXECUTE FUNCTION "reject_invoice_mutation"();
