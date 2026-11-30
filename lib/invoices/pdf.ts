import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { Invoice } from "@prisma/client";

let fontBytes: Promise<Buffer> | undefined;
// V1 must remain stable for issued snapshots. Introduce a new renderer version for future layouts.
export async function renderInvoicePdf(invoice: Invoice): Promise<Uint8Array> {
  if (invoice.rendererVersion !== 1) throw new Error("Unsupported invoice renderer version");
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setCreationDate(invoice.issuedAt);
  pdf.setModificationDate(invoice.issuedAt);
  pdf.setProducer("event-management invoice renderer v1");
  pdf.setCreator("event-management");
  pdf.setTitle(`Rechnung ${invoice.invoiceNumber}`);
  const font = await pdf.embedFont(await (fontBytes ??= readFile(path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf"))), { subset: true });
  let page = pdf.addPage([595.28, 841.89]), y = 790;
  const line = (value: string, size = 11) => {
    // Character wrapping also handles long names without whitespace; controls cannot inject layout.
    const text = value.replace(/[\u0000-\u001f\u007f]/g, " ");
    let current = "";
    const draw = () => {
      if (y < 55) { page = pdf.addPage([595.28, 841.89]); y = 790; }
      page.drawText(current, { x: 50, y, size, font, color: rgb(0.12, 0.12, 0.12) });
      y -= size + 7;
    };
    for (const char of text) {
      if (current && font.widthOfTextAtSize(current + char, size) > 495) { draw(); current = ""; }
      current += char;
    }
    draw();
  };
  const gap = () => { y -= 14; };
  const date = (value: Date) => new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "Europe/Berlin" }).format(value);
  const time = (value: Date) => new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(value);
  const money = (minor: number) => `${(minor / 100).toFixed(2).replace(".", ",")} €`;
  line(invoice.issuerName, 17);
  line(invoice.issuerAddressLine1);
  if (invoice.issuerAddressLine2) line(invoice.issuerAddressLine2);
  line(`${invoice.issuerPostalCode} ${invoice.issuerCity} · ${invoice.issuerCountryCode}`);
  if (invoice.issuerTaxNumber) line(`Steuernummer: ${invoice.issuerTaxNumber}`);
  if (invoice.issuerVatId) line(`USt-IdNr.: ${invoice.issuerVatId}`);
  gap();
  line(`Rechnung ${invoice.invoiceNumber}`, 20);
  line(`Ausstellungsdatum: ${date(invoice.issuedAt)}`);
  if (invoice.customerName) line(`Kunde: ${invoice.customerName}`);
  gap();
  line(invoice.serviceDescription, 13);
  line(`Leistungsbeginn: ${time(invoice.serviceBeginsAt)} (Europe/Berlin)`);
  if (invoice.serviceEndsAt) line(`Leistungsende: ${time(invoice.serviceEndsAt)} (Europe/Berlin)`);
  if (invoice.venueName) line(`Veranstaltungsort: ${invoice.venueName}`);
  for (const value of [invoice.venueAddressLine1, invoice.venueAddressLine2,
    [invoice.venuePostalCode, invoice.venueCity].filter(Boolean).join(" "), invoice.venueCountryCode]) if (value) line(value);
  gap();
  line(`Menge: ${invoice.quantity} Tickets · Einzelpreis (brutto): ${money(invoice.unitPriceMinor)}`);
  line(`Ticketpreis gesamt: ${money(invoice.originalAmountMinor)}`);
  if (invoice.discountAmountMinor) line(`Rabatt: −${money(invoice.discountAmountMinor)}`);
  if (invoice.voucherAmountMinor) line(`Wertgutschein: −${money(invoice.voucherAmountMinor)}`);
  line(`Rechnungsbetrag (brutto): ${money(invoice.grossMinor)}`, 15);
  if (invoice.taxSource === "COMPANY_SMALL_BUSINESS") {
    line("Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG.");
  } else if (invoice.taxRate.isZero()) {
    line(`Steuersatz: 0 % · Steuerland: ${invoice.taxCountryCode}`);
  } else {
    line(`Nettobetrag: ${money(invoice.netMinor)}`);
    line(`Enthaltene Umsatzsteuer (${invoice.taxRate.toString().replace(".", ",")} %): ${money(invoice.taxMinor)}`);
    line(`Steuerland: ${invoice.taxCountryCode}`);
  }
  if (invoice.stripePaidMinor !== null) line(`Über Stripe bezahlt: ${money(invoice.stripePaidMinor)}`);
  return pdf.save();
}
