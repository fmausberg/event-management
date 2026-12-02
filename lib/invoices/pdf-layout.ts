import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import type { Invoice } from "@prisma/client";

let fontBytes: Promise<Buffer> | undefined;

// Presentation can change; invoice content always comes from the immutable snapshot.
export async function renderInvoiceLayout(invoice: Invoice): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setCreationDate(invoice.issuedAt);
  pdf.setModificationDate(invoice.issuedAt);
  pdf.setProducer("event-management");
  pdf.setCreator("event-management");
  pdf.setTitle(`Rechnung ${invoice.invoiceNumber}`);
  const font = await pdf.embedFont(await (fontBytes ??= readFile(path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf"))), { subset: true });
  const ink = rgb(.09, .13, .15), muted = rgb(.38, .43, .45);
  const teal = rgb(0, .486, .502), pale = rgb(.937, .980, .980), border = rgb(.85, .89, .90);
  const left = 46, right = 549;
  let page = pdf.addPage([595.28, 841.89]), y = 790;
  const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, " ");
  const draw = (value: string, x: number, at: number, size = 10, color = ink) => page.drawText(clean(value), { x, y: at, size, font, color });
  const alignRight = (value: string, x: number, at: number, size = 10, color = ink) => draw(value, x - font.widthOfTextAtSize(clean(value), size), at, size, color);
  const rule = (at: number) => page.drawLine({ start: { x: left, y: at }, end: { x: right, y: at }, thickness: .6, color: border });
  const wrap = (value: string, maxWidth: number, size: number) => {
    const lines: string[] = []; let current = "";
    for (const word of clean(value).split(/\s+/)) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) { current = candidate; continue; }
      if (current) { lines.push(current); current = ""; }
      for (const char of word) {
        if (current && font.widthOfTextAtSize(current + char, size) > maxWidth) { lines.push(current); current = ""; }
        current += char;
      }
    }
    if (current) lines.push(current);
    return lines;
  };
  const room = (height: number) => {
    if (y - height >= 70) return;
    page = pdf.addPage([595.28, 841.89]);
    draw(`RECHNUNG · ${invoice.invoiceNumber}`, left, 790, 10, teal);
    rule(774); y = 750;
  };
  const paragraph = (value: string, x: number, maxWidth: number, size = 9, color = muted) => {
    for (const text of wrap(value, maxWidth, size)) { room(size + 5); draw(text, x, y, size, color); y -= size + 5; }
  };
  const money = (minor: number) => `${(minor / 100).toFixed(2).replace(".", ",")} €`;
  const date = (value: Date) => new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeZone: "Europe/Berlin" }).format(value);
  const time = (value: Date) => new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" }).format(value);

  page.drawRectangle({ x: left, y: 797, width: 34, height: 4, color: teal });
  draw("RECHNUNG", left, 757, 27);
  draw(invoice.invoiceNumber, left, 733, 11, muted);
  let issuerY = 790;
  const issuerLine = (value: string, size = 9, color = muted) => {
    for (const text of wrap(value, 225, size)) { alignRight(text, right, issuerY, size, color); issuerY -= size + 5; }
  };
  issuerLine(invoice.issuerName, 13, teal);
  issuerLine(invoice.issuerAddressLine1);
  if (invoice.issuerAddressLine2) issuerLine(invoice.issuerAddressLine2);
  issuerLine(`${invoice.issuerPostalCode} ${invoice.issuerCity} · ${invoice.issuerCountryCode}`);
  if (invoice.issuerTaxNumber) issuerLine(`Steuernummer: ${invoice.issuerTaxNumber}`, 8);
  if (invoice.issuerVatId) issuerLine(`USt-IdNr.: ${invoice.issuerVatId}`, 8);
  y = Math.min(issuerY - 28, 677);
  rule(y + 12);
  draw("RECHNUNG AN", left, y - 10, 8, muted);
  draw("AUSSTELLUNGSDATUM", 370, y - 10, 8, muted);
  draw(date(invoice.issuedAt), 370, y - 29, 11);
  y -= 29;
  paragraph(invoice.customerName || "Privatkunde", left, 290, 11, ink);
  y -= 29;

  room(60);
  page.drawRectangle({ x: left, y: y - 14, width: right - left, height: 29, color: pale });
  draw("LEISTUNG", left + 12, y - 3, 8, teal);
  alignRight("MENGE", 365, y - 3, 8, teal);
  alignRight("EINZELPREIS", 451, y - 3, 8, teal);
  alignRight("GESAMT", right - 12, y - 3, 8, teal);
  y -= 39;
  alignRight(String(invoice.quantity), 365, y, 10);
  alignRight(money(invoice.unitPriceMinor), 451, y, 10);
  alignRight(money(invoice.originalAmountMinor), right - 12, y, 10);
  paragraph(invoice.eventName, left + 12, 260, 11, ink);
  y -= 3;
  paragraph(invoice.serviceDescription, left + 12, 260, 8.5);
  y -= 6;
  paragraph(`Beginn: ${time(invoice.serviceBeginsAt)} Uhr`, left + 12, 260, 8.5);
  if (invoice.serviceEndsAt) paragraph(`Ende: ${time(invoice.serviceEndsAt)} Uhr`, left + 12, 260, 8.5);
  const venue = [invoice.venueName, invoice.venueAddressLine1, invoice.venueAddressLine2,
    [invoice.venuePostalCode, invoice.venueCity].filter(Boolean).join(" "), invoice.venueCountryCode].filter(Boolean).join(" · ");
  if (venue) paragraph(venue, left + 12, 260, 8.5);
  y -= 12; room(20); rule(y); y -= 28;

  room(240);
  const amountRow = (label: string, value: number) => {
    draw(label, 286, y, 9, muted); alignRight(money(value), right - 12, y, 10); y -= 23;
  };
  amountRow("Ticketpreis gesamt", invoice.originalAmountMinor);
  if (invoice.discountAmountMinor) amountRow("Rabatt", -invoice.discountAmountMinor);
  if (invoice.voucherAmountMinor) amountRow("Wertgutschein", -invoice.voucherAmountMinor);
  y -= 4;
  page.drawRectangle({ x: 274, y: y - 17, width: right - 274, height: 40, color: pale });
  draw("Rechnungsbetrag", 286, y - 2, 11, teal);
  alignRight(money(invoice.grossMinor), right - 12, y - 2, 16, teal);
  y -= 44;
  if (invoice.taxSource === "COMPANY_SMALL_BUSINESS") {
    paragraph("Steuerbefreiung für Kleinunternehmer gemäß § 19 UStG.", 286, 251, 8);
  } else if (invoice.taxRate.isZero()) {
    paragraph(`Steuersatz: 0 % · Steuerland: ${invoice.taxCountryCode}`, 286, 251, 8);
  } else {
    amountRow("Nettobetrag", invoice.netMinor);
    amountRow(`Enthaltene USt. (${invoice.taxRate.toString().replace(".", ",")} %)`, invoice.taxMinor);
    paragraph(`Steuerland: ${invoice.taxCountryCode}`, 286, 251, 8);
  }
  if (invoice.stripePaidMinor !== null) { y -= 12; paragraph(`Über Stripe bezahlt: ${money(invoice.stripePaidMinor)}`, 286, 251, 8); }
  const pages = pdf.getPages();
  pages.forEach((p, index) => {
    p.drawLine({ start: { x: left, y: 48 }, end: { x: right, y: 48 }, thickness: .6, color: border });
    p.drawText(invoice.invoiceNumber, { x: left, y: 32, size: 8, font, color: muted });
    const text = `${index + 1} / ${pages.length}`;
    p.drawText(text, { x: right - font.widthOfTextAtSize(text, 8), y: 32, size: 8, font, color: muted });
  });
  return pdf.save();
}
