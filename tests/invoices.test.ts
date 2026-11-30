import { beforeEach, expect, it, vi } from "vitest";
import { Prisma, type Company } from "@prisma/client";
import { getOrIssueInvoice, invoiceSnapshot } from "@/lib/invoices/service";

const { auth, db, tx, counter } = vi.hoisted(() => {
  const counter = vi.fn();
  const tx = { $queryRaw: vi.fn(), booking: { findFirst: vi.fn(), findFirstOrThrow: vi.fn() }, payment: { findUnique: vi.fn() }, company: { findUniqueOrThrow: vi.fn() }, invoice: { create: vi.fn() }, invoiceXml: { create: vi.fn() } };
  return { auth: vi.fn(), tx, counter, db: { $transaction: vi.fn(), user: { findUnique: vi.fn() }, company: { findUnique: vi.fn() }, companyMembership: { findUnique: vi.fn() } } };
});
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));

const issuer = { id: "company", number: 17, name: "Yoga Müller", legalName: "Yoga Müller GmbH", addressLine1: "Straße 1", addressLine2: null, postalCode: "10115", city: "Berlin", countryCode: "DE", taxNumber: null, vatId: "DE123456789", billingEmail: null, isSmallBusiness: false } as Company;
function booking() {
  return { id: "booking", eventId: "event", quantity: 2, status: "CONFIRMED", customerName: "Jörg", invoice: null,
    event: { id: "event", companyId: "company", name: "Yoga", beginsAt: new Date("2026-11-30T12:00Z"), endsAt: null, venue: null },
    payment: { bookingId: "booking", status: "PAID", amount: 11900, currency: "EUR" },
    price: { bookingId: "booking", eventId: "event", companyId: "company", quantity: 2, currency: "EUR", unitPriceMinor: 10000, originalAmountMinor: 20000, discountAmountMinor: 3100, voucherAmountMinor: 5000, payableAmountMinor: 11900, taxGrossMinor: 11900, taxNetMinor: 10000, taxMinor: 1900, taxRate: new Prisma.Decimal(19), taxCountryCode: "DE", taxSource: "COMPANY_COUNTRY_RULE", calculationVersion: 1, taxCalculationVersion: 1 },
  } as unknown as Parameters<typeof invoiceSnapshot>[0] & { invoice: unknown };
}
beforeEach(() => {
  vi.resetAllMocks();
  auth.mockResolvedValue({ user: { id: "actor" } });
  db.user.findUnique.mockResolvedValue({ role: "USER" });
  db.company.findUnique.mockResolvedValue({ id: "company", slug: "demo", name: "Demo" });
  db.companyMembership.findUnique.mockResolvedValue({ role: "COMPANY_USER", status: "ACTIVE" });
  db.$transaction.mockImplementation(async work => work(tx));
  tx.booking.findFirst.mockResolvedValue(booking());
  tx.booking.findFirstOrThrow.mockResolvedValue(booking());
  tx.company.findUniqueOrThrow.mockResolvedValue(issuer);
  tx.payment.findUnique.mockResolvedValue(booking().payment);
  counter.mockResolvedValue({ lastNumber: 1 });
  tx.$queryRaw.mockImplementation(async (parts, ...values) => parts.join("").includes('INSERT INTO "InvoiceCounter"') ? [await counter(...values)] : []);
  tx.invoice.create.mockImplementation(async ({ data }) => ({ ...data, id: "invoice", createdAt: data.issuedAt }));
  tx.invoiceXml.create.mockImplementation(async ({ data }) => ({ ...data, createdAt: new Date() }));
});
it.each(["COMPANY_USER", "COMPANY_ADMIN"])("issues for authorized %s using the company scope", async role => {
  db.companyMembership.findUnique.mockResolvedValue({ role, status: "ACTIVE" });
  const result = await getOrIssueInvoice("demo", "booking");
  expect(result.invoiceNumber).toBe(`RE-EP-${new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "Europe/Berlin" }).format(result.issuedAt)}-000001`);
  expect(counter).toHaveBeenCalledWith("company", result.invoiceYear);
  expect(tx.booking.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "booking", event: { companyId: "company" } } }));
  expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "ReadCommitted" });
  expect(result).toMatchObject({ grossMinor: 11900, netMinor: 10000, taxMinor: 1900, discountAmountMinor: 3100, voucherAmountMinor: 5000, unitPriceMinor: 10000, stripePaidMinor: 11900 });
});
it("follows the existing platform-admin convention", async () => {
  db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
  await expect(getOrIssueInvoice("demo", "booking")).resolves.toHaveProperty("invoiceNumber");
});
it.each([null, { user: { id: "actor" } }])("rejects unauthenticated or suspended actors", async session => {
  auth.mockResolvedValue(session);
  db.companyMembership.findUnique.mockResolvedValue({ status: "SUSPENDED" });
  await expect(getOrIssueInvoice("demo", "booking")).rejects.toThrow();
  expect(db.$transaction).not.toHaveBeenCalled();
});
it("rejects a booking outside the authorized company", async () => {
  tx.booking.findFirst.mockResolvedValue(null);
  await expect(getOrIssueInvoice("demo", "booking")).rejects.toThrow("nicht gefunden");
  expect(counter).not.toHaveBeenCalled();
});
it("rechecks the locked payment instead of trusting the initial read", async () => {
  tx.payment.findUnique.mockResolvedValue({ ...booking().payment, status: "REFUNDED" });
  await expect(getOrIssueInvoice("demo", "booking")).rejects.toThrow("abgeschlossene Zahlung");
  expect(counter).not.toHaveBeenCalled();
});
it("reuses an issued snapshot even after live data or payment status changes", async () => {
  const row = booking(); row.status = "CANCELLED"; row.price = null;
  row.invoice = { id: "existing", companyId: "company", invoiceNumber: "RE-17-8" };
  tx.booking.findFirst.mockResolvedValue(row);
  expect(await getOrIssueInvoice("demo", "booking")).toEqual(row.invoice);
  expect(tx.company.findUniqueOrThrow).not.toHaveBeenCalled();
  expect(tx.booking.findFirstOrThrow).not.toHaveBeenCalled();
  expect(counter).not.toHaveBeenCalled();
});
it("serializes simultaneous clicks before allocating a number", async () => {
  // Model the PostgreSQL Booking row lock at the query boundary, not at $transaction.
  let release!: () => void, allocated = 0, stored: unknown = null;
  const firstLocked = Promise.withResolvers<void>();
  const unlocked = new Promise<void>(resolve => { release = resolve; });
  let locks = 0;
  tx.$queryRaw.mockImplementation(async parts => {
    if (parts.join("").includes('FROM "Booking"')) {
      if (++locks === 1) firstLocked.resolve(); else await unlocked;
    }
    if (parts.join("").includes('INSERT INTO "InvoiceCounter"')) return [await counter()];
    return [];
  });
  tx.booking.findFirst.mockImplementation(async () => ({ ...booking(), invoice: stored }));
  counter.mockImplementation(async () => ({ lastNumber: ++allocated }));
  tx.invoice.create.mockImplementation(async ({ data }) => { stored = { ...data, id: "only" }; return stored; });
  tx.invoiceXml.create.mockImplementation(async ({ data }) => {
    const xml = { ...data, createdAt: new Date() };
    (stored as Record<string, unknown>).xml = xml;
    return xml;
  });
  const first = getOrIssueInvoice("demo", "booking");
  await firstLocked.promise;
  const second = getOrIssueInvoice("demo", "booking");
  const result = await first; release();
  expect(await second).toEqual(result);
  expect(allocated).toBe(1);
  expect(tx.invoice.create).toHaveBeenCalledTimes(1);
  expect(tx.invoiceXml.create).toHaveBeenCalledTimes(1);
});
it("requires a real issuer VAT identifier for new MINIMUM documents before allocating a number", async () => {
  tx.company.findUniqueOrThrow.mockResolvedValue({ ...issuer, vatId: null });
  await expect(getOrIssueInvoice("demo", "booking")).rejects.toThrow("USt-IdNr.");
  expect(counter).not.toHaveBeenCalled();
});
it("supports a confirmed free booking without Payment", () => {
  const row = booking(); row.payment = null;
  Object.assign(row.price!, { unitPriceMinor: 0, originalAmountMinor: 0, discountAmountMinor: 0, voucherAmountMinor: 0, payableAmountMinor: 0, taxGrossMinor: 0, taxNetMinor: 0, taxMinor: 0 });
  expect(invoiceSnapshot(row, issuer)).toMatchObject({ grossMinor: 0, stripePaidMinor: null });
});
it.each([
  (b: ReturnType<typeof booking>) => { b.status = "PENDING_PAYMENT"; },
  (b: ReturnType<typeof booking>) => { b.status = "EXPIRED"; },
  (b: ReturnType<typeof booking>) => { b.payment!.status = "PENDING"; },
  (b: ReturnType<typeof booking>) => { b.payment!.status = "REFUNDED"; },
  (b: ReturnType<typeof booking>) => { b.price = null; },
  (b: ReturnType<typeof booking>) => { b.price!.companyId = "other"; },
  (b: ReturnType<typeof booking>) => { b.price!.eventId = "other"; },
  (b: ReturnType<typeof booking>) => { b.price!.bookingId = "other"; },
  (b: ReturnType<typeof booking>) => { b.price!.quantity = 1; },
  (b: ReturnType<typeof booking>) => { b.event.beginsAt = null; },
  (b: ReturnType<typeof booking>) => { b.payment!.amount++; },
  (b: ReturnType<typeof booking>) => { b.payment!.currency = "USD"; },
  (b: ReturnType<typeof booking>) => { b.payment = null; },
  (b: ReturnType<typeof booking>) => { b.price!.taxRate = null; },
  (b: ReturnType<typeof booking>) => { b.price!.taxMinor = null; },
])("blocks invalid booking inside the transaction before consuming any number (%#)", async change => {
  const row = booking(); change(row); tx.booking.findFirst.mockResolvedValue(row);
  tx.booking.findFirstOrThrow.mockResolvedValue(row);
  tx.payment.findUnique.mockResolvedValue(row.payment);
  await expect(getOrIssueInvoice("demo", "booking")).rejects.toThrow();
  expect(counter).not.toHaveBeenCalled();
});
it("accepts 250 EUR exactly and blocks 250.01 for the whole booking", () => {
  const row = booking();
  Object.assign(row.price!, { unitPriceMinor: 12500, originalAmountMinor: 25000, discountAmountMinor: 0, voucherAmountMinor: 0, payableAmountMinor: 25000, taxGrossMinor: 25000, taxNetMinor: 25000, taxMinor: 0, taxRate: new Prisma.Decimal(0) });
  row.payment!.amount = 25000;
  expect(invoiceSnapshot(row, issuer).grossMinor).toBe(25000);
  Object.assign(row.price!, { originalAmountMinor: 25002, unitPriceMinor: 12501, payableAmountMinor: 25002 });
  expect(() => invoiceSnapshot(row, issuer)).toThrow("250 EUR");
});
it.each(["addressLine1", "postalCode", "city", "countryCode"])("requires issuer %s", field => {
  expect(() => invoiceSnapshot(booking(), { ...issuer, [field]: null })).toThrow("Company Admin");
});
it("preserves tax exemption independently of current company small business status", () => {
  const row = booking(); Object.assign(row.price!, { taxSource: "COMPANY_SMALL_BUSINESS", taxRate: new Prisma.Decimal(0), taxMinor: 0, taxNetMinor: 11900 });
  expect(invoiceSnapshot(row, issuer)).toMatchObject({ issuerIsSmallBusiness: false, taxSource: "COMPANY_SMALL_BUSINESS", taxMinor: 0 });
});
