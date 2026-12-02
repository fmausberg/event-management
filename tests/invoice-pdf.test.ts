import { expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { snapshot } from "./fixtures/invoice";
import { PDFDocument, PDFPage } from "pdf-lib";
import { renderInvoicePdf } from "@/lib/invoices/pdf";
import { readFileSync } from "node:fs";
vi.mock("server-only", () => ({}));



it("renders reproducible PDF bytes solely from the immutable snapshot with an embedded Unicode font", async () => {
  const draw = vi.spyOn(PDFPage.prototype, "drawText");
  const first = await renderInvoicePdf(snapshot);
  expect(Buffer.from(first).subarray(0, 5).toString()).toBe("%PDF-");
  expect(await renderInvoicePdf(snapshot)).toEqual(first);
  const document = await PDFDocument.load(first);
  expect(document.getTitle()).toBe("Rechnung RE-17-1");
  expect(document.getCreationDate()).toEqual(snapshot.issuedAt);
  expect(document.getPageCount()).toBe(1);
  const text = draw.mock.calls.map(([value]) => value).join("\n");
  expect(text).toContain("Müller & Söhne");
  expect(text).toContain("119,00 €");
  expect(text).toContain("Wertgutschein");
  expect(text).toContain("-50,00 €");
  expect(text).toContain("Enthaltene USt. (19 %)");
  expect(text).toContain("19,00 €");
  expect(text).not.toContain("internal");
});
it.each(["COMPANY_SMALL_BUSINESS", "EVENT_OVERRIDE"] as const)("renders zero rate %s without inventing a tax amount", async taxSource => {
  const draw = vi.spyOn(PDFPage.prototype, "drawText");
  expect(await renderInvoicePdf({ ...snapshot, taxSource, taxRate: new Prisma.Decimal(0), taxMinor: 0, netMinor: 11900 })).toBeInstanceOf(Uint8Array);
  const text = draw.mock.calls.map(([value]) => value).join("\n");
  expect(text).not.toContain("Enthaltene USt.");
  expect(text.includes("§ 19 UStG")).toBe(taxSource === "COMPANY_SMALL_BUSINESS");
  if (taxSource === "EVENT_OVERRIDE") expect(text).toContain("Steuersatz: 0 %");
});
it("paginates long immutable descriptions", async () => {
  const pdf = await PDFDocument.load(await renderInvoicePdf({ ...snapshot, serviceDescription: "Überlange Veranstaltung ".repeat(300) }));
  expect(pdf.getPageCount()).toBeGreaterThan(1);
});
it("has no PDF file persistence or live business data dependencies", () => {
  const source = readFileSync("lib/invoices/pdf.ts", "utf8");
  expect(source).not.toMatch(/writeFile|createWriteStream|getPrisma|stripe\//);
});
