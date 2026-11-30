import "server-only";
import { Prisma, type Booking, type BookingPrice, type Company, type Event, type Payment, type Venue } from "@prisma/client";
import { requireCompanyAccess } from "@/lib/companies/members";
import { getPrisma } from "@/lib/db/prisma";
import { companyBillingSchema } from "@/lib/companies/billing";
import { isCountryCode } from "@/lib/taxes/countries";
import { generateInvoiceXml, validateInvoiceXml, hasZugferdSellerId, type InvoiceDocument } from "./xml";
import { formatInvoiceNumber, invoiceYear } from "./number";

export class InvoiceError extends Error {}
type Source = Booking & { price: BookingPrice | null; payment: Payment | null; event: Event & { venue: Venue | null } };

// Copy monetary values verbatim. Validation never substitutes current prices or tax rules.
export function invoiceSnapshot(booking: Source, company: Company) {
  const price = booking.price, payment = booking.payment, event = booking.event;
  if (booking.status !== "CONFIRMED" || payment && payment.status !== "PAID")
    throw new InvoiceError("Eine Rechnung erfordert eine bestätigte Buchung und eine abgeschlossene Zahlung.");
  if (!price) throw new InvoiceError("Für diese historische Buchung fehlt ein belastbarer BookingPrice-Snapshot.");
  if (event.companyId !== company.id || price.companyId !== company.id || price.bookingId !== booking.id || price.eventId !== booking.eventId || event.id !== booking.eventId || price.quantity !== booking.quantity || event.venue && event.venue.companyId !== company.id)
    throw new InvoiceError("Buchung und Preissnapshot sind inkonsistent. Bitte den Support kontaktieren.");
  const amounts = [price.unitPriceMinor, price.originalAmountMinor, price.discountAmountMinor, price.voucherAmountMinor, price.payableAmountMinor];
  if (amounts.some(n => !Number.isSafeInteger(n) || n < 0) || !Number.isSafeInteger(price.quantity) || price.quantity < 1 || price.originalAmountMinor !== price.unitPriceMinor * price.quantity || price.originalAmountMinor !== price.discountAmountMinor + price.voucherAmountMinor + price.payableAmountMinor || price.calculationVersion < 1)
    throw new InvoiceError("Der Preissnapshot ist inkonsistent. Bitte den Support kontaktieren.");
  if (price.currency !== "EUR" || price.payableAmountMinor > 25000)
    throw new InvoiceError("Rechnungen ohne Kundenanschrift sind hier nur bis einschließlich 250 EUR möglich.");
  if (payment ? payment.bookingId !== booking.id || payment.currency !== price.currency || payment.amount !== price.payableAmountMinor : price.payableAmountMinor !== 0)
    throw new InvoiceError("Zahlung und Preissnapshot stimmen nicht überein.");
  if (price.taxRate === null || !price.taxCountryCode || !isCountryCode(price.taxCountryCode) || !price.taxSource || price.taxCalculationVersion !== 1 || [price.taxGrossMinor, price.taxNetMinor, price.taxMinor].some(n => n === null || !Number.isSafeInteger(n) || n < 0) || price.taxGrossMinor !== price.payableAmountMinor || price.taxNetMinor! + price.taxMinor! !== price.taxGrossMinor || price.taxRate.lt(0) || price.taxRate.gt(100) || price.taxRate.isZero() && price.taxMinor !== 0 || price.taxSource === "COMPANY_SMALL_BUSINESS" && (price.taxCountryCode !== "DE" || !price.taxRate.isZero()))
    throw new InvoiceError("Der Steuer-Snapshot fehlt oder ist inkonsistent. Historische Steuern werden nicht nachberechnet.");
  const fields = Object.fromEntries(["legalName", "addressLine1", "addressLine2", "postalCode", "city", "countryCode", "taxNumber", "vatId", "billingEmail"].map(key => [key, company[key as keyof Company] ?? ""]));
  const billing = companyBillingSchema.safeParse({ ...fields, isSmallBusiness: company.isSmallBusiness });
  if (!billing.success || !(company.legalName?.trim() || company.name.trim()) || !company.addressLine1?.trim() || !company.postalCode?.trim() || !company.city?.trim() || !company.countryCode || !isCountryCode(company.countryCode))
    throw new InvoiceError("Die Ausstellerdaten sind unvollständig. Ein Company Admin muss Rechnungsname und vollständige Geschäftsanschrift in den Company-Einstellungen ergänzen.");
  if (!event.beginsAt || event.endsAt && event.endsAt < event.beginsAt)
    throw new InvoiceError("Für die Rechnung fehlt ein gültiges Leistungsdatum der Veranstaltung.");
  return {
    issuerName: company.legalName?.trim() || company.name.trim(), issuerAddressLine1: company.addressLine1,
    issuerAddressLine2: company.addressLine2, issuerPostalCode: company.postalCode, issuerCity: company.city,
    issuerCountryCode: company.countryCode, issuerTaxNumber: company.taxNumber, issuerVatId: company.vatId,
    issuerIsSmallBusiness: company.isSmallBusiness, customerName: booking.customerName,
    eventName: event.name, serviceDescription: `Eventticket / Teilnahme an der Veranstaltung: ${event.name}`,
    serviceBeginsAt: event.beginsAt, serviceEndsAt: event.endsAt,
    venueName: event.venue?.name ?? null, venueAddressLine1: event.venue?.addressLine1 ?? null,
    venueAddressLine2: event.venue?.addressLine2 ?? null, venuePostalCode: event.venue?.postalCode ?? null,
    venueCity: event.venue?.city ?? null, venueCountryCode: event.venue?.countryCode ?? null,
    quantity: price.quantity, unitPriceMinor: price.unitPriceMinor, currency: price.currency,
    originalAmountMinor: price.originalAmountMinor, discountAmountMinor: price.discountAmountMinor,
    voucherAmountMinor: price.voucherAmountMinor, grossMinor: price.taxGrossMinor!, netMinor: price.taxNetMinor!, taxMinor: price.taxMinor!,
    taxRate: price.taxRate, taxCountryCode: price.taxCountryCode, taxSource: price.taxSource,
    stripePaidMinor: payment?.amount ?? null, calculationVersion: price.calculationVersion, taxCalculationVersion: price.taxCalculationVersion,
  };
}

export async function getOrIssueInvoice(slug: string, bookingId: string) {
  const { company } = await requireCompanyAccess(slug);
  if (!bookingId || bookingId.length > 191) throw new InvoiceError("Die Buchung wurde nicht gefunden.");
  return getPrisma().$transaction(async tx => {
    const withXml = async (invoice: InvoiceDocument) => {
      if (invoice.xml) return invoice;
      // Existing invoices gain an append-only attachment from their stored snapshot.
      // The original Invoice is never updated and no current master data is consulted.
      const document = generateInvoiceXml(invoice);
      await validateInvoiceXml(document.content);
      const xml = await tx.invoiceXml.create({ data: { invoiceId: invoice.id, ...document } });
      return { ...invoice, xml };
    };
    // Same-booking requests serialize BEFORE inspecting Invoice or touching the counter.
    await tx.$queryRaw`SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE`;
    const existing = await tx.booking.findFirst({ where: { id: bookingId, event: { companyId: company.id } }, select: { invoice: { include: { xml: true } } } });
    if (!existing) throw new InvoiceError("Die Buchung wurde nicht gefunden.");
    if (existing.invoice) {
      if (existing.invoice.companyId !== company.id) throw new InvoiceError("Die Rechnungszuordnung ist inkonsistent.");
      // A legacy issuer without VAT identification cannot satisfy MINIMUM BR-CO-26.
      // Keep its existing ordinary PDF available instead of fabricating an identifier.
      if (!existing.invoice.xml && !hasZugferdSellerId(existing.invoice.issuerVatId)) return existing.invoice;
      return withXml(existing.invoice);
    }
    const booking = await tx.booking.findFirstOrThrow({ where: { id: bookingId, event: { companyId: company.id } }, include: { price: true, payment: true, event: { include: { venue: true } } } });
    // Lock payment state too: a concurrent refund must not change it mid-issuance.
    if (booking.payment) await tx.$queryRaw`SELECT "id" FROM "Payment" WHERE "bookingId" = ${bookingId} FOR UPDATE`;
    const payment = booking.payment ? await tx.payment.findUnique({ where: { bookingId } }) : null;
    const issuer = await tx.company.findUniqueOrThrow({ where: { id: company.id } });
    const snapshot = invoiceSnapshot({ ...booking, payment }, issuer);
    if (!hasZugferdSellerId(snapshot.issuerVatId)) throw new InvoiceError("Für ZUGFeRD MINIMUM fehlt eine USt-IdNr. mit gültigem Länderpräfix beim Aussteller. Ein Company Admin muss das vorhandene Feld USt-IdNr. in den Company-Einstellungen prüfen. Eine Steuernummer allein genügt diesem Profil nicht.");
    const issuedAt = new Date();
    const year = invoiceYear(issuedAt);
    // Explicit PostgreSQL upsert locks exactly this company's calendar-year counter.
    // A new year starts at 1; a rollback restores the counter with the invoice.
    const [counter] = await tx.$queryRaw<{ lastNumber: number }[]>`INSERT INTO "InvoiceCounter" ("companyId", "invoiceYear", "lastNumber") VALUES (${company.id}, ${year}, 1) ON CONFLICT ("companyId", "invoiceYear") DO UPDATE SET "lastNumber" = "InvoiceCounter"."lastNumber" + 1 RETURNING "lastNumber"`;
    const invoice = await tx.invoice.create({ data: { ...snapshot, companyId: company.id, bookingId, invoiceYear: year, invoiceNumber: formatInvoiceNumber(issuedAt, counter.lastNumber), sequenceNumber: counter.lastNumber, issuedAt, status: "ISSUED" } });
    return withXml(invoice);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}
