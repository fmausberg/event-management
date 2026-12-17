import * as voucherService from "@/lib/vouchers/service";
import * as voucherSettlement from "@/lib/vouchers/settlement";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { bookPublicEvent, previewPublicVoucher } from "@/app/(public)/events/[companySlug]/[eventId]/actions";
import Page from "@/app/(public)/events/[companySlug]/[eventId]/page";
import { createBookingToken, readBookingToken, readBookingConfirmationToken } from "@/lib/bookings/public-token";
import * as ticketTokens from "@/lib/tickets/public-token";
import { revalidatePath } from "next/cache";
import { sendMail } from "@/lib/mail";
import { MARKETING_CONSENT_TEXT, TERMS_VERSION } from "@/lib/legal";
import { decryptPaymentMail } from "@/lib/payments/mail";
import { refreshConnectAccount } from "@/lib/payments/connect";
import { ensureCheckout } from "@/lib/payments/checkout";
vi.mock("@/lib/payments/connect", () => ({ refreshConnectAccount: vi.fn() }));
vi.mock("@/lib/payments/checkout", () => ({ ensureCheckout: vi.fn() }));
vi.mock("@/lib/mail", () => ({ sendMail: vi.fn() }));
const { auth, db, rate } = vi.hoisted(() => ({ auth: vi.fn(), rate: vi.fn(), db: { marketingConsent: { findFirst: vi.fn(), create: vi.fn() }, mailOutbox: { create: vi.fn() }, event: { findFirst: vi.fn(), findUniqueOrThrow: vi.fn() }, company: { findUniqueOrThrow: vi.fn() }, companyTaxRule: { findUnique: vi.fn() }, booking: { findUnique: vi.fn(), aggregate: vi.fn(), create: vi.fn(), update: vi.fn() }, bookingPrice: { create: vi.fn() }, payment: { findUniqueOrThrow: vi.fn(), create: vi.fn() }, ticket: { createMany: vi.fn() }, ticketMail: { create: vi.fn(), updateMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn() }, $transaction: vi.fn() } }));
vi.mock("@/lib/companies/notifications", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/companies/notifications")>(), queueBookingNotification: vi.fn() }));
vi.mock("@/auth", () => ({ auth }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/auth/rate-limit", () => ({ consumeAuthAttempt: rate }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); }, redirect: (url: string) => { throw new Error(`REDIRECT:${url}`); } }));
const event = { id: "event-1", companyId: "company-1", name: "Yoga", shortdescription: "Yoga session", description: "Bring a mat.", trainerName: "Ada", status: "PUBLISHED", beginsAt: new Date("2099-10-16T08:00:00Z"), endsAt: new Date("2099-10-16T09:00:00Z"), maxSeats: 10, ticketPrice: { toFixed: () => "0.00" }, currency: "EUR", company: { slug: "yoga", name: "Studio" }, venue: null, eventSeries: null };
function confirmedBooking(number = 42) { return { eventId: "event-1", number, status: "CONFIRMED", quantity: 2, userId: null, customerName: "Ada", customerEmail: "ada@example.com", voucherRedemption: null, voucherBalanceUses: [] }; }
function form(token = createBookingToken("event-1", "0.00", "EUR"), overrides: Record<string, string> = {}) {
 const data = new FormData(); Object.entries({ token, name: " Ada ", email: " ADA@example.com ", quantity: "2", termsAccepted: "yes", ...overrides }).forEach(([k, v]) => data.set(k, v)); return data;
}
beforeEach(() => {
  vi.stubEnv("TICKET_CODE_ENCRYPTION_KEYS", JSON.stringify({ active: "k1", keys: { k1: Buffer.alloc(32, 7).toString("base64") } }));

 vi.stubEnv("AUTH_URL", "https://events.example.com");
 vi.resetAllMocks(); auth.mockResolvedValue(null); vi.stubEnv("AUTH_SECRET", "test-only-booking-secret");
 rate.mockResolvedValue(true); db.event.findFirst.mockResolvedValue(event);
 // Tax snapshot inputs: German venue with a 19 % company rule.
 db.event.findUniqueOrThrow.mockResolvedValue({ companyId: "company-1", taxRateOverride: null, venue: { companyId: "company-1", countryCode: "DE" }, eventSeries: null });
 db.company.findUniqueOrThrow.mockResolvedValue({ isSmallBusiness: false });
 db.companyTaxRule.findUnique.mockResolvedValue({ rate: new Prisma.Decimal(19) }); db.booking.findUnique.mockResolvedValue(null);
 db.booking.aggregate.mockResolvedValue({ _sum: { quantity: 3 } }); db.booking.create.mockResolvedValue({ number: 42 });
 db.ticketMail.create.mockImplementation(async ({ data }) => ({ id: "mail-1", ...data }));
 db.ticketMail.updateMany.mockResolvedValue({ count: 1 });
 db.ticketMail.findFirst.mockImplementation(async () => ({ ...db.ticketMail.create.mock.calls[0][0].data, attempts: 1 }));
 db.$transaction.mockImplementation(async (callback) => callback(db));
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
it("creates a guest booking with normalized contact details, trusted status and event", async () => {
 const token = createBookingToken("event-1", "0.00", "EUR");
 expect(await bookPublicEvent("yoga", "event-1", {}, form(token, { userId: "foreign", status: "CANCELLED", ticketPrice: "0" }))).toMatchObject({ success: true, number: 42 });
 expect(db.booking.create).toHaveBeenCalledWith({ data: { id: readBookingToken(token)!.id, eventId: "event-1", userId: null, customerName: "Ada", customerEmail: "ada@example.com", quantity: 2, status: "PENDING_PAYMENT", reservedUntil: expect.any(Date), platform: null, origin: "PLATFORM", externalBookingId: null, termsAcceptedAt: expect.any(Date), termsVersion: TERMS_VERSION }, select: { number: true } });
 expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
 expect(db.event.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "event-1", company: { slug: "yoga" } } }));
});
it("returns a signed confirmation URL for free bookings without creating a payment", async () => {
 const token = createBookingToken("event-1", "0.00", "EUR");
 const result = await bookPublicEvent("yoga", "event-1", {}, form(token));
 expect(result.confirmationUrl).toMatch(/^\/booking\/payment\//);
 const confirmationToken = result.confirmationUrl!.split("/").at(-1)!;
 expect(readBookingConfirmationToken(confirmationToken)).toBe(readBookingToken(token)!.id);
 expect(readBookingConfirmationToken(`${confirmationToken.slice(0, -1)}!`)).toBeNull();
 expect(db.payment.create).not.toHaveBeenCalled();
});
it("reserves paid tickets at the trusted price and redirects without issuing tickets or mail", async () => {
 const company = { stripeAccountId: "acct_studio", stripeChargesEnabled: true, stripePayoutsEnabled: true };
 db.event.findFirst.mockResolvedValue({ ...event, companyId: "company-1", company, ticketPrice: { toFixed: () => "12.50" } });
 vi.mocked(refreshConnectAccount).mockResolvedValue(company as Awaited<ReturnType<typeof refreshConnectAccount>>);
 db.payment.findUniqueOrThrow.mockResolvedValue({ id: "payment-1" });
 vi.mocked(ensureCheckout).mockResolvedValue({ status: "open", url: "https://checkout.stripe.com/test" } as Awaited<ReturnType<typeof ensureCheckout>>);
 await expect(bookPublicEvent("yoga", "event-1", {}, form(createBookingToken("event-1", "12.50", "EUR"), { ticketPrice: "0.01", stripeAccountId: "acct_attacker" }))).rejects.toThrow("REDIRECT:https://checkout.stripe.com/test");
 const data = db.booking.create.mock.calls[0][0].data;
 expect(data).toMatchObject({ status: "PENDING_PAYMENT", reservedUntil: expect.any(Date), quantity: 2 });
 expect(db.payment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ amount: 2500, currency: "EUR", stripeAccountId: "acct_studio", checkoutRequest: expect.objectContaining({ allowed_payment_method_types: ["card"], line_items: [{ price_data: { currency: "eur", unit_amount: 2500, product_data: { name: "Yoga (2 Tickets)" } }, quantity: 1 }] }) }) });
 expect(db.booking.aggregate).toHaveBeenCalledWith({ where: { eventId: "event-1", status: { in: ["CONFIRMED", "PENDING_PAYMENT"] } }, _sum: { quantity: true } });
 expect(db.ticket.createMany).not.toHaveBeenCalled();
 expect(sendMail).not.toHaveBeenCalled();
});
it("refuses paid bookings until the connected account can charge and pay out", async () => {
 db.event.findFirst.mockResolvedValue({ ...event, companyId: "company-1", ticketPrice: { toFixed: () => "12.50" } });
 vi.mocked(refreshConnectAccount).mockResolvedValue({ stripeAccountId: "acct_studio", stripeChargesEnabled: false, stripePayoutsEnabled: false } as Awaited<ReturnType<typeof refreshConnectAccount>>);
 expect((await bookPublicEvent("yoga", "event-1", {}, form(createBookingToken("event-1", "12.50", "EUR")))).message).toContain("nicht freigeschaltet");
 expect(db.payment.create).not.toHaveBeenCalled();
 expect(db.ticket.createMany).not.toHaveBeenCalled();
 expect(ensureCheckout).not.toHaveBeenCalled();
});
it("does not turn an expired or cancelled booking into a confirmation", async () => {
 db.booking.findUnique.mockResolvedValue({ eventId: "event-1", number: 42, status: "EXPIRED" });
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).success).toBeUndefined();
 expect(db.ticket.createMany).not.toHaveBeenCalled();
});
it("associates public bookings with the authenticated user", async () => {
 auth.mockResolvedValue({ user: { id: "user-1" } });
 const token = createBookingToken("event-1", "0.00", "EUR");
 await bookPublicEvent("yoga", "event-1", {}, form(token));
 expect(db.booking.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: "user-1" }), select: { number: true } });
});
it("reuses an existing booking for repeated submission without inserting again", async () => {
 db.booking.findUnique.mockResolvedValue(confirmedBooking());
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).number).toBe(42);
 expect(db.booking.create).not.toHaveBeenCalled();
 expect(db.ticket.createMany).not.toHaveBeenCalled();
 expect(sendMail).not.toHaveBeenCalled();
});
it("queues confirmation atomically, sends after commit and does not duplicate it on replay", async () => {
 const data = form();
 db.$transaction.mockImplementationOnce(async (callback) => {
  const result = await callback(db);
  expect(db.ticketMail.create).toHaveBeenCalledTimes(1);
  expect(sendMail).not.toHaveBeenCalled();
  return result;
 });
 expect((await bookPublicEvent("yoga", "event-1", {}, data)).success).toBe(true);
 const queued = db.ticketMail.create.mock.calls[0][0].data;
 expect(queued.requestKey).toBe(`initial:${queued.bookingId}`);
 expect(decryptPaymentMail(queued.encryptedMessage)).toMatchObject({ to: "ada@example.com", text: expect.stringContaining("Event: Yoga") });
 db.booking.findUnique.mockResolvedValue(confirmedBooking());
 await bookPublicEvent("yoga", "event-1", {}, data);
 expect(db.ticketMail.create).toHaveBeenCalledTimes(1);
 expect(sendMail).toHaveBeenCalledTimes(1);
 expect(sendMail).toHaveBeenCalledWith(decryptPaymentMail(queued.encryptedMessage));
});
it("sends no confirmation when committing the transaction fails", async () => {
 db.$transaction.mockImplementation(async (callback) => {
  await callback(db);
  throw new Error("commit failed");
 });
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).success).toBeUndefined();
 expect(sendMail).not.toHaveBeenCalled();
});
it("keeps the booking successful and schedules a retry when immediate SMTP delivery fails", async () => {
 vi.spyOn(console, "error").mockImplementation(() => {});
 vi.mocked(sendMail).mockRejectedValueOnce(new Error("SMTP unavailable"));
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).success).toBe(true);
 expect(sendMail).toHaveBeenCalledTimes(1);
 expect(db.ticketMail.updateMany).toHaveBeenLastCalledWith(expect.objectContaining({
  data: expect.objectContaining({ lastError: "DELIVERY_FAILED", availableAt: expect.any(Date), lockedUntil: null }),
 }));
 expect(db.ticketMail.updateMany.mock.calls.at(-1)![0].data).not.toHaveProperty("encryptedMessage");
 expect(revalidatePath).toHaveBeenCalled();
});
it("rolls back free booking and tickets if initial outbox insertion fails", async () => {
 let persisted = { bookings: 0, tickets: 0, mails: 0 };
 db.$transaction.mockImplementation(async (callback) => {
  const staged = { ...persisted };
  const tx = { bookingPrice: db.bookingPrice, event: db.event, company: db.company, companyTaxRule: db.companyTaxRule, booking: { ...db.booking, create: vi.fn(async () => { staged.bookings++; return { number: 42 }; }) },
   ticket: { createMany: vi.fn(async ({ data }) => { staged.tickets += data.length; }) },
   ticketMail: { create: vi.fn(async () => { staged.mails++; throw new Error("outbox write failed"); }) },
  };
  const result = await callback(tx);
  persisted = staged;
  return result;
 });
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).success).toBeUndefined();
 expect(persisted).toEqual({ bookings: 0, tickets: 0, mails: 0 });
 expect(sendMail).not.toHaveBeenCalled();
});
it.each([1, 2, 7])("creates exactly %i valid tickets and persists their hashes and ciphertexts", async (quantity) => {
 const generated = vi.spyOn(ticketTokens, "createTicketToken");
 const token = createBookingToken("event-1", "0.00", "EUR");
 const result = await bookPublicEvent("yoga", "event-1", {}, form(token, { quantity: String(quantity) }));
 expect(result.success).toBe(true);
 expect(generated).toHaveBeenCalledTimes(quantity);
 expect(db.ticket.createMany).toHaveBeenCalledExactlyOnceWith({ data: generated.mock.results.map(({ value }) => ({
  bookingId: readBookingToken(token)!.id, status: "VALID", publicTokenHash: value.publicTokenHash, encryptedPublicToken: value.encryptedPublicToken,
 })) });
 expect(new Set(generated.mock.results.map(({ value }) => value.publicTokenHash)).size).toBe(quantity);
 const persisted = JSON.stringify([db.booking.create.mock.calls, db.ticket.createMany.mock.calls, result]);
 for (const { value } of generated.mock.results) expect(persisted).not.toContain(value.token);
 const mail = decryptPaymentMail(db.ticketMail.create.mock.calls[0][0].data.encryptedMessage);
 for (const { value } of generated.mock.results) {
  expect(mail.text).toContain(`https://events.example.com/tickets#${value.token}`);
  expect(mail.html).toContain(`href="https://events.example.com/tickets#${value.token}"`);
 }
});
it("does not add tickets when the same successful form is submitted again", async () => {
 const data = form();
 const first = await bookPublicEvent("yoga", "event-1", {}, data);
 db.booking.findUnique.mockResolvedValue(confirmedBooking(first.number));
 expect(await bookPublicEvent("yoga", "event-1", {}, data)).toEqual(first);
 expect(db.booking.create).toHaveBeenCalledTimes(1);
 expect(db.ticket.createMany).toHaveBeenCalledTimes(1);
});
it("does not issue tickets or send mail if ticket encryption is not configured", async () => {
 vi.stubEnv("TICKET_CODE_ENCRYPTION_KEYS", "");
 vi.spyOn(console, "error").mockImplementation(() => {});
 const result = await bookPublicEvent("yoga", "event-1", {}, form());
 expect(result.success).toBeUndefined();
 expect(db.ticket.createMany).not.toHaveBeenCalled();
 expect(sendMail).not.toHaveBeenCalled();
 expect(console.error).toHaveBeenCalledWith("[tickets:create] Code unavailable", "CONFIG");
});
it("propagates ticket failures out of the transaction and permits a clean retry", async () => {
 // This transaction double commits staged writes only if the callback resolves.
 // Separate clients also ensure both writes use the transaction, not the root client.
 let committed: { booking: boolean; tickets: number } = { booking: false, tickets: 0 };
 const failure = new Error("ticket insert failed");
 const tx = {
  event: db.event, bookingPrice: db.bookingPrice, company: db.company, companyTaxRule: db.companyTaxRule,
  booking: { update: db.booking.update, findUnique: db.booking.findUnique, aggregate: db.booking.aggregate, create: vi.fn() },
  ticket: { createMany: vi.fn() },
  ticketMail: { create: vi.fn().mockResolvedValue({ id: "mail-1" }) },
 };
 let rolledBack: unknown;
 let fail = true;
 db.$transaction.mockImplementation(async (callback) => {
  const staged = { ...committed };
  tx.booking.create.mockImplementation(async () => { staged.booking = true; return { number: 42 }; });
  tx.ticket.createMany.mockImplementation(async ({ data }) => {
   staged.tickets += data.length;
   if (fail) throw failure;
   return { count: data.length };
  });
  try {
   const result = await callback(tx);
   committed = staged;
   return result;
  } catch (error) { rolledBack = error; throw error; }
 });
 const data = form();
 const result = await bookPublicEvent("yoga", "event-1", {}, data);
 expect(result.success).toBeUndefined();
 expect(result.message).toContain("nicht abgeschlossen");
 expect(rolledBack).toBe(failure);
 expect(committed).toEqual({ booking: false, tickets: 0 });
 expect(revalidatePath).not.toHaveBeenCalled();
 expect(db.booking.create).not.toHaveBeenCalled();
 expect(db.ticket.createMany).not.toHaveBeenCalled();
 fail = false;
 expect((await bookPublicEvent("yoga", "event-1", {}, data)).success).toBe(true);
 expect(committed).toEqual({ booking: true, tickets: 2 });
});
it.each(["DRAFT", "CANCELLED", "COMPLETED"])("rejects status %s", async (status) => {
 db.event.findFirst.mockResolvedValue({ ...event, status });
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).success).toBeUndefined(); expect(db.booking.create).not.toHaveBeenCalled();
});
it("rejects past or missing events", async () => {
 db.event.findFirst.mockResolvedValue({ ...event, beginsAt: new Date(0) });
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).success).toBeUndefined();
 db.event.findFirst.mockResolvedValue(null);
 expect((await bookPublicEvent("other", "event-1", {}, form())).success).toBeUndefined();
});
it("rejects overbooking and changed prices", async () => {
 db.booking.aggregate.mockResolvedValue({ _sum: { quantity: 9 } });
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).message).toContain("genügend");
 expect((await bookPublicEvent("yoga", "event-1", {}, form(createBookingToken("event-1", "1.00", "EUR")))).message).toContain("Preis");
 expect(db.booking.create).not.toHaveBeenCalled();
});
it("requires authentic unexpired tokens for the correct event", async () => {
 const token = createBookingToken("event-1", "0.00", "EUR");
 expect(readBookingToken(token + "x")).toBeNull();
 expect((await bookPublicEvent("yoga", "other", {}, form(token))).success).toBeUndefined();
 const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 7200000);
 expect(readBookingToken(token)).toBeNull(); now.mockRestore();
 expect(db.$transaction).not.toHaveBeenCalled();
});
it.each([{ name: " " }, { email: "invalid" }, { quantity: "0" }, { quantity: "1.5" }, { quantity: "-2" }])("rejects invalid input %j", async (input) => {
 const data = form(); Object.entries(input).forEach(([key, value]) => data.set(key, value));
 expect((await bookPublicEvent("yoga", "event-1", {}, data)).success).toBeUndefined(); expect(db.$transaction).not.toHaveBeenCalled();
});
it("requires the terms on the server and states the contract details in the confirmation", async () => {
 expect((await bookPublicEvent("yoga", "event-1", {}, form(undefined, { termsAccepted: "" }))).message).toContain("AGB");
 expect(db.$transaction).not.toHaveBeenCalled();
 await bookPublicEvent("yoga", "event-1", {}, form());
 const mail = decryptPaymentMail(db.ticketMail.create.mock.calls[0][0].data.encryptedMessage);
 for (const body of [mail.text, mail.html]) { expect(body).toContain("Vertragspartner: Event Yoga GmbH"); expect(body).toContain("Stornierung: "); }
});
it("requests marketing consent only when ticked and never confirms it by booking", async () => {
 await bookPublicEvent("yoga", "event-1", {}, form());
 expect(db.marketingConsent.create).not.toHaveBeenCalled();
 db.marketingConsent.create.mockResolvedValue({ id: "consent-1" });
 expect((await bookPublicEvent("yoga", "event-1", {}, form(undefined, { marketingConsent: "yes" }))).success).toBe(true);
 const data = db.marketingConsent.create.mock.calls[0][0].data;
 expect(data).toMatchObject({ email: "ada@example.com", source: "BOOKING", consentText: MARKETING_CONSENT_TEXT });
 expect(data).not.toHaveProperty("status");
 expect(db.mailOutbox.create).toHaveBeenCalledWith({ data: expect.objectContaining({ kind: "MARKETING_CONFIRMATION", requestKey: "marketing-confirmation:consent-1" }) });
});
it("handles throttling and concurrency conflicts", async () => {
 rate.mockResolvedValue(false);
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).message).toContain("15 Minuten");
 rate.mockResolvedValue(true);
 db.$transaction.mockRejectedValue(new Prisma.PrismaClientKnownRequestError("conflict", { code: "P2034", clientVersion: "test" }));
 expect((await bookPublicEvent("yoga", "event-1", {}, form())).message).toContain("gleichzeitig");
});
it("renders event details, booking form and sold-out state without exposing customer data", async () => {
 const props = { params: Promise.resolve({ companySlug: "yoga", eventId: "event-1" }) };
 const html = renderToStaticMarkup(await Page(props));
 expect(html).toContain("Yoga"); expect(html).toContain("Jetzt buchen"); expect(html).toContain("7 Plätze verfügbar"); expect(html).toContain("Stripe");
 expect(db.event.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "event-1", status: "PUBLISHED", trainers: { none: { responseStatus: { not: "ACCEPTED" } } }, AND: [{ OR: [{ venueApproval: { is: null } }, { venueApproval: { is: { status: "ACCEPTED" } } }] }], company: { slug: "yoga" } } }));
 db.booking.aggregate.mockResolvedValue({ _sum: { quantity: 10 } });
 expect(renderToStaticMarkup(await Page(props))).toContain("Ausgebucht");
 db.event.findFirst.mockResolvedValue(null);
 await expect(Page(props)).rejects.toThrow("NOT_FOUND");
});
it("displays only linked trainer first names instead of the legacy text", async () => {
 db.event.findFirst.mockResolvedValue({ ...event, trainerName: "Old trainer", trainers: [{ trainer: { firstName: "Ada", lastName: "Lovelace" } }, { trainer: { firstName: "Grace", lastName: "Hopper" } }] });
 const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ companySlug: "yoga", eventId: "event-1" }) }));
 expect(html).toContain("Ada &amp; Grace"); expect(html).not.toContain("Lovelace"); expect(html).not.toContain("Hopper"); expect(html).not.toContain("Old trainer");
 expect(db.event.findFirst).toHaveBeenCalledWith(expect.objectContaining({ select: expect.objectContaining({ trainers: { orderBy: { trainer: { lastName: "asc" } }, select: { trainer: { select: { firstName: true } } } } }) }));
});
it("uses the event cover image on the booking page", async () => {
 db.event.findFirst.mockResolvedValue({ ...event, imageUrl: "https://res.cloudinary.com/test/image/upload/cover.jpg", eventSeries: { imageUrl: "https://images.example/series.jpg" } });
 const html = renderToStaticMarkup(await Page({ params: Promise.resolve({ companySlug: "yoga", eventId: "event-1" }) }));
 expect(html).toContain('src="https://res.cloudinary.com/test/image/upload/c_fill,g_center,w_1280,h_720/q_auto:good/f_auto/cover.jpg"'); expect(html).not.toContain('src="https://images.example/series.jpg"');
});

it("previews only server-calculated prices without reserving or creating a booking", async () => {
 const quote = vi.spyOn(voucherService, "quoteVoucher").mockResolvedValue({ ok: true, value: voucherPrice(500, 0, 2000) });
 const result = await previewPublicVoucher("yoga", "event-1", form(undefined, { code: "PROMO" }));
 expect(result.price?.payableAmountMinor).toBe(2000);
 expect(quote).toHaveBeenCalledWith({ eventId: "event-1", email: "ada@example.com", quantity: 2, code: "PROMO" });
 expect(db.booking.create).not.toHaveBeenCalled();
 expect(db.$transaction).not.toHaveBeenCalled();
});
function voucherPrice(discount: number, voucher: number, payable: number) {
 return { currency: "EUR" as const, unitPriceMinor: 1250, quantity: 2, originalAmountMinor: 2500,
  discountAmountMinor: discount, voucherAmountMinor: voucher, payableAmountMinor: payable,
  eligibleQuantity: 2, eligibleAmountMinor: 2500, requiresCheckout: payable > 0 };
}
it.each([[500, 0, 2000], [0, 1001, 1499]])("uses the recalculated voucher remainder in Stripe (%i discount, %i balance)", async (discount, balance, payable) => {
 const company = { stripeAccountId: "acct_studio", stripeChargesEnabled: true, stripePayoutsEnabled: true };
 db.event.findFirst.mockResolvedValue({ ...event, company, ticketPrice: { toFixed: () => "12.50" } });
 vi.mocked(refreshConnectAccount).mockResolvedValue(company as Awaited<ReturnType<typeof refreshConnectAccount>>);
 const reserve = vi.spyOn(voucherService, "reserveVoucherInTransaction").mockResolvedValue({ bookingId: "booking", replay: false, price: voucherPrice(discount, balance, payable) });
 db.payment.findUniqueOrThrow.mockResolvedValue({ id: "payment" });
 vi.mocked(ensureCheckout).mockResolvedValue({ status: "open", url: "https://checkout.stripe.com/test" } as Awaited<ReturnType<typeof ensureCheckout>>);
 await expect(bookPublicEvent("yoga", "event-1", {}, form(createBookingToken("event-1", "12.50", "EUR"), { code: "PROMO", payableAmountMinor: "0" }))).rejects.toThrow("REDIRECT:");
 expect(reserve).toHaveBeenCalledWith(db, expect.objectContaining({ code: "PROMO", quantity: 2 }), null);
 expect(db.payment.create.mock.calls[0][0].data.amount).toBe(payable);
 expect(db.payment.create.mock.calls[0][0].data.checkoutRequest.line_items[0]).toMatchObject({ quantity: 1, price_data: { unit_amount: payable } });
 expect(db.ticket.createMany).not.toHaveBeenCalled();
});
it.each([[2500, 0], [0, 2500]])("settles zero-payment vouchers atomically before issuing tickets (%i/%i)", async (discount, balance) => {
 db.event.findFirst.mockResolvedValue({ ...event, ticketPrice: { toFixed: () => "12.50" } });
 vi.spyOn(voucherService, "reserveVoucherInTransaction").mockResolvedValue({ bookingId: "booking", replay: false, price: voucherPrice(discount, balance, 0) });
 const commit = vi.spyOn(voucherSettlement, "commitVoucherInTransaction").mockImplementation(async tx => {
  expect(tx).toBe(db); expect(db.ticket.createMany).not.toHaveBeenCalled(); expect(sendMail).not.toHaveBeenCalled();
 });
 expect(await bookPublicEvent("yoga", "event-1", {}, form(createBookingToken("event-1", "12.50", "EUR"), { code: "PROMO" }))).toMatchObject({ success: true });
 expect(commit).toHaveBeenCalledOnce(); expect(db.ticket.createMany).toHaveBeenCalledOnce();
 expect(db.booking.update).toHaveBeenCalledWith({ where: expect.any(Object), data: { status: "CONFIRMED", reservedUntil: null } });
 expect(db.payment.create).not.toHaveBeenCalled(); expect(ensureCheckout).not.toHaveBeenCalled(); expect(refreshConnectAccount).not.toHaveBeenCalled();
});
it.each<Record<string, string>>([{ quantity: "3" }, { code: "PROMO" }])("rejects replay changes %j", async changes => {
 db.booking.findUnique.mockResolvedValue(confirmedBooking());
 expect((await bookPublicEvent("yoga", "event-1", {}, form(undefined, changes))).success).toBeUndefined();
 expect(db.ticket.createMany).not.toHaveBeenCalled(); expect(db.booking.create).not.toHaveBeenCalled();
});
