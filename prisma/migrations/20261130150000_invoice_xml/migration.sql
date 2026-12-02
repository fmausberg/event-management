-- Layout is a presentation concern. Persist the original XML independently.
-- Applies directly after booking_invoices; dropping the column also drops its CHECK.
ALTER TABLE "Invoice" DROP COLUMN "rendererVersion";
CREATE TABLE "InvoiceXml" (
 "invoiceId" TEXT PRIMARY KEY REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE RESTRICT,
 "content" TEXT NOT NULL CHECK (length("content") > 0),
 "sha256" TEXT NOT NULL CHECK ("sha256" ~ '^[a-f0-9]{64}$'),
 "profile" TEXT NOT NULL CHECK ("profile" = 'MINIMUM'),
 "formatVersion" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TRIGGER "InvoiceXml_no_update_or_delete" BEFORE UPDATE OR DELETE ON "InvoiceXml"
 FOR EACH ROW EXECUTE FUNCTION "reject_invoice_mutation"();
CREATE TRIGGER "InvoiceXml_no_truncate" BEFORE TRUNCATE ON "InvoiceXml"
 FOR EACH STATEMENT EXECUTE FUNCTION "reject_invoice_mutation"();
