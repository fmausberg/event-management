import { expect, it, vi } from "vitest";
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { generateInvoiceXml, validateInvoiceXml } from "@/lib/invoices/xml";
import { renderInvoicePdf } from "@/lib/invoices/pdf";
import { snapshot } from "./fixtures/invoice";
vi.mock("server-only", () => ({}));

it("generates MINIMUM without customer addresses and preserves monetary snapshot values", async () => {
  const invoice = { ...snapshot, issuerVatId: "DE123456789", customerName: "A & B <Privatkunde>" };
  const document = generateInvoiceXml(invoice);
  await expect(validateInvoiceXml(document.content)).resolves.toBeUndefined();
  expect(document.content).toContain("A &amp; B &lt;Privatkunde&gt;");
  const buyer = document.content.match(/<ram:BuyerTradeParty>([\s\S]*?)<\/ram:BuyerTradeParty>/)![1];
  expect(buyer).not.toContain("PostalTradeAddress");
  expect(document.content).toContain("<ram:TaxBasisTotalAmount>100.00</ram:TaxBasisTotalAmount>");
  expect(document.content).toContain("<ram:GrandTotalAmount>119.00</ram:GrandTotalAmount>");
  expect(document.content).toContain("<ram:DuePayableAmount>0.00</ram:DuePayableAmount>");
  expect(generateInvoiceXml(invoice)).toEqual(document);
});
it("rejects absent seller identification and malformed XML", async () => {
  expect(() => generateInvoiceXml(snapshot)).toThrow("VAT identifier");
  await expect(validateInvoiceXml("<invalid/>")).rejects.toThrow();
});
it("embeds exactly the stored UTF-8 XML and detects a damaged attachment", async () => {
  const invoice = { ...snapshot, issuerVatId: "DE123456789" };
  const xml = { ...generateInvoiceXml(invoice), invoiceId: invoice.id, createdAt: invoice.issuedAt };
  const pdf = await PDFDocument.load(await renderInvoicePdf({ ...invoice, xml }));
  const names = pdf.catalog.lookup(PDFName.of("Names"), PDFDict).lookup(PDFName.of("EmbeddedFiles"), PDFDict).lookup(PDFName.of("Names"), PDFArray);
  const spec = names.lookup(1, PDFDict);
  expect(spec.get(PDFName.of("AFRelationship"))?.toString()).toBe("/Data");
  const stream = spec.lookup(PDFName.of("EF"), PDFDict).lookup(PDFName.of("F"));
  if (!(stream instanceof PDFRawStream)) throw new Error("Expected an embedded XML stream");
  expect(Buffer.from(decodePDFRawStream(stream).decode()).toString("utf8")).toBe(xml.content);
  expect(pdf.catalog.get(PDFName.of("OutputIntents"))).toBeDefined();
  await expect(renderInvoicePdf({ ...invoice, xml: { ...xml, content: "<tampered/>" } })).rejects.toThrow("damaged");
});
