import { expect, it } from "vitest";
import { formatInvoiceNumber, invoiceYear } from "@/lib/invoices/number";

it("uses the requested prefix, Berlin issue year and six-digit minimum sequence", () => {
  expect(formatInvoiceNumber(new Date("2026-06-01T12:00:00Z"), 1)).toBe("RE-EP-2026-000001");
  expect(formatInvoiceNumber(new Date("2026-06-01T12:00:00Z"), 12345)).toBe("RE-EP-2026-012345");
  expect(formatInvoiceNumber(new Date("2026-06-01T12:00:00Z"), 1000000)).toBe("RE-EP-2026-1000000");
  expect(formatInvoiceNumber(new Date("2026-12-31T23:30:00Z"), 42)).toBe("RE-EP-2027-000042");
});

it("uses the Berlin year boundary for selecting the annual counter", () => {
  expect(invoiceYear(new Date("2026-12-31T22:59:59Z"))).toBe(2026);
  expect(invoiceYear(new Date("2026-12-31T23:00:00Z"))).toBe(2027);
  expect(formatInvoiceNumber(new Date("2026-12-31T23:00:00Z"), 1)).toBe("RE-EP-2027-000001");
});
