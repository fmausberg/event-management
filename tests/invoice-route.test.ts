import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/company/[companyKey]/bookings/[bookingId]/invoice/route";
import { InvoiceError } from "@/lib/invoices/service";
import { MemberAccessError } from "@/lib/companies/members";
const { issue, render } = vi.hoisted(() => ({ issue: vi.fn(), render: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/invoices/service", async original => ({ ...await original<typeof import("@/lib/invoices/service")>(), getOrIssueInvoice: issue }));
vi.mock("@/lib/invoices/pdf", () => ({ renderInvoicePdf: render }));
const context = { params: Promise.resolve({ companyKey: "demo", bookingId: "booking" }) };
const request = (origin = "https://example.com") => new Request("https://example.com/company/demo/bookings/booking/invoice", { method: "POST", headers: { origin } });
beforeEach(() => { vi.resetAllMocks(); issue.mockResolvedValue({ invoiceNumber: "RE-17-1", secret: "not-public" }); render.mockResolvedValue(new TextEncoder().encode("%PDF-test")); });
it("returns a private PDF attachment and passes the stored snapshot to the renderer", async () => {
  const response = await POST(request(), context);
  expect(issue).toHaveBeenCalledWith("demo", "booking");
  expect(render).toHaveBeenCalledWith({ invoiceNumber: "RE-17-1", secret: "not-public" });
  expect(response.headers.get("content-type")).toBe("application/pdf");
  expect(response.headers.get("content-disposition")).toBe('attachment; filename="Rechnung-RE-17-1.pdf"');
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  expect(await response.text()).toBe("%PDF-test");
});
it("rejects cross-origin issuance before authorization or data access", async () => {
  expect((await POST(request("https://other.com"), context)).status).toBe(403);
  expect(issue).not.toHaveBeenCalled();
});
it("accepts the public host behind the existing reverse proxy", async () => {
  const request = new Request("http://localhost:3000/company/demo/bookings/booking/invoice", { method: "POST", headers: { origin: "https://events.example.com", "x-forwarded-host": "events.example.com" } });
  expect((await POST(request, context)).status).toBe(200);
});
it.each([[new MemberAccessError("UNAUTHENTICATED"), 401], [new MemberAccessError("FORBIDDEN"), 403], [new InvoiceError("Kein Snapshot"), 422], [new Error("stripe-secret"), 500]])("returns safe errors (%#)", async (error, status) => {
  issue.mockRejectedValue(error);
  const response = await POST(request(), context);
  expect(response.status).toBe(status);
  expect(await response.text()).not.toContain("stripe-secret");
  expect(render).not.toHaveBeenCalled();
});
