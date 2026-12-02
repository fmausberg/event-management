import { Prisma, type Invoice } from "@prisma/client";

export const snapshot = {
  id: "internal", companyId: "company", bookingId: "booking", invoiceNumber: "RE-17-1", invoiceYear: 2026, sequenceNumber: 1,
  status: "ISSUED", issuedAt: new Date("2026-11-30T12:00Z"), createdAt: new Date("2026-11-30T12:00Z"),
  issuerName: "Müller & Söhne", issuerAddressLine1: "Straße 1", issuerAddressLine2: null, issuerPostalCode: "10115", issuerCity: "Berlin", issuerCountryCode: "DE", issuerTaxNumber: null, issuerVatId: null, issuerIsSmallBusiness: false,
  customerName: "Jörg", eventName: "Yoga", serviceDescription: "Eventticket / Teilnahme: Yoga", serviceBeginsAt: new Date("2026-12-01T12:00Z"), serviceEndsAt: null,
  venueName: "Studio", venueAddressLine1: null, venueAddressLine2: null, venuePostalCode: null, venueCity: null, venueCountryCode: null,
  quantity: 2, unitPriceMinor: 10000, currency: "EUR", originalAmountMinor: 20000, discountAmountMinor: 3100, voucherAmountMinor: 5000, grossMinor: 11900, netMinor: 10000, taxMinor: 1900, taxRate: new Prisma.Decimal(19), taxCountryCode: "DE", taxSource: "COMPANY_COUNTRY_RULE", stripePaidMinor: 11900, calculationVersion: 1, taxCalculationVersion: 1,
} satisfies Invoice;
