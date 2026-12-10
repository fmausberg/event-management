import { describe, expect, it } from "vitest";
import { BookingImportError, decodeCsvBytes, detectDelimiter, looseKey, parseCsv } from "@/lib/booking-imports/csv";
import { parseBookingExport } from "@/lib/booking-imports/profiles";
import { parseAmount, parseLocalDateTime } from "@/lib/booking-imports/values";

const eventbriteHeader = "Bestellnummer,Datum der Bestellung,Vorname Käufer,Nachname Käufer,Käufer-E-Mail,Telefonnummer,Eventname,Event-ID,Event-Startdatum,Event-Startuhrzeit,Zeitzone des Events,Veranstaltungsort,Ticketmenge,Anzahl Zusatzartikel,Währung,Zahlungsstatus,Bruttoumsatz";

describe("csv helpers", () => {
  it("parses quotes, doubled quotes, BOM and CRLF", () => {
    expect(parseCsv('﻿a;"b;c";"d ""e"""\r\n1;2;3\r\n', ";")).toEqual([["a", "b;c", 'd "e"'], ["1", "2", "3"]]);
  });
  it("detects the delimiter from the header", () => {
    expect(detectDelimiter('"A";"B";"C"\n1;2;3')).toBe(";");
    expect(detectDelimiter("A,B,C\n1,2,3")).toBe(",");
  });
  it("falls back to Windows-1252 and rejects Excel files", () => {
    expect(decodeCsvBytes(new Uint8Array([0x4b, 0xe4, 0x75])).text).toBe("Käu");
    expect(() => decodeCsvBytes(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0]))).toThrow(BookingImportError);
  });
  it("compares names regardless of broken umlauts", () => {
    expect(looseKey("Aperol Yoga in Düsseldorf ")).toBe(looseKey("Aperol Yoga in D�sseldorf"));
  });
});

describe("values", () => {
  it("parses German and ISO wall times in the event time zone", () => {
    expect(parseLocalDateTime("21.11.2026 18:00")?.toISOString()).toBe("2026-11-21T17:00:00.000Z");
    expect(parseLocalDateTime("10.07.2026 18:00")?.toISOString()).toBe("2026-07-10T16:00:00.000Z");
    expect(parseLocalDateTime("2026-12-19", "Europe/London", "18:00:00")?.toISOString()).toBe("2026-12-19T18:00:00.000Z");
    expect(parseLocalDateTime("31.02.2026 10:00")).toBeNull();
  });
  it("parses amounts with currency symbols and both decimal styles", () => {
    expect(parseAmount("1,26 €")).toBe(1.26);
    expect(parseAmount("39 �")).toBe(39);
    expect(parseAmount("1.234,50")).toBe(1234.5);
    expect(parseAmount("44.85")).toBe(44.85);
    expect(parseAmount("-")).toBeNull();
  });
});

describe("platform profiles", () => {
  it("reads Eventbrite orders, keeps the Eventbrite event id and unwraps fully quoted rows", () => {
    const csv = [
      eventbriteHeader,
      "1001,2026-07-05 15:32:44,Ada,Muster,ADA@example.com,,Aperol Yoga,555,2026-12-19,18:00:00,Europe/Berlin,Studio,2,0,EUR,Eventbrite Completed,34",
      '"1002,2026-07-06 10:00:00,Bo,Beispiel,bo@example.com,,Aperol Yoga,555,2026-12-19,18:00:00,Europe/Berlin,""Studio, Raum 2"",1,0,EUR,Refunded,0"',
      "1003,2026-07-07 10:00:00,Cy,Test,cy@example.com,,Aperol Yoga,555,2026-12-19,18:00:00,Europe/Berlin,Studio,1,0,EUR,Pending,0",
    ].join("\r\n");
    const result = parseBookingExport(csv);
    expect(result.platform).toBe("EVENTBRITE");
    expect(result.events).toMatchObject([{ key: "555", name: "Aperol Yoga", beginsAt: new Date("2026-12-19T17:00:00Z") }]);
    expect(result.bookings).toMatchObject([
      { externalBookingId: "1001", quantity: 2, status: "CONFIRMED", customerName: "Ada Muster", customerEmail: "ada@example.com", bookedAt: new Date("2026-07-05T13:32:44Z") },
      { externalBookingId: "1002", quantity: 1, status: "CANCELLED" },
    ]);
    expect(result.issues).toMatchObject([{ line: 4, kind: "warning" }]);
  });

  it("fingerprints Eversports participants stably and keeps identical rows apart", () => {
    const header = '"Beginn";"Ende";"Aktivität";"Ort";"Trainer";"Kundennummer";"Vorname";"Nachname";"E-Mail";"Clubgroup name";"Newsletter";"Produkt";"Preis";"Anwesend";"Telefonnummer"';
    const row = (first: string) => `"23.10.2026 19:00";"23.10.2026 20:00";"Wein Yoga ";"Linz";"";"";"${first}";"Muster";"family@example.com";"Extern";"nein";"Wein Yoga";"39,00 €";"nein";""`;
    const text = [header, row("Eva"), row("Kim"), row("Kim")].join("\n");
    const first = parseBookingExport(text);
    expect(first.platform).toBe("EVERSPORTS");
    expect(first.events).toMatchObject([{ key: "name:weinyoga@2026-10-23T19:00", endsAt: new Date("2026-10-23T18:00:00Z") }]);
    expect(first.bookings).toHaveLength(3);
    expect(new Set(first.bookings.map(booking => booking.externalBookingId)).size).toBe(3);
    expect(first.bookings.every(booking => booking.bookedAt === null && booking.quantity === 1)).toBe(true);
    expect(parseBookingExport(text).bookings.map(booking => booking.externalBookingId)).toEqual(first.bookings.map(booking => booking.externalBookingId));
  });

  it("groups Oeticket tickets by order number", () => {
    const text = [
      "Barcode;Status;Preiskategorie;Preis-Variante;Ticketpreis;Verkaufskanal;Vorname;Nachname;Firma;E-Mail;Bestellnr.;Buchungsdatum;Eventdatum;Event",
      "111;valid;Eintrittskarte;Normalpreis;44.85;Netzwerk;;;;;9001;25.10.2026 08:57;21.11.2026 18:00;Aperol Yoga in Wien",
      "112;valid;Eintrittskarte;Normalpreis;44.85;Netzwerk;;;;;9001;25.10.2026 08:57;21.11.2026 18:00;Aperol Yoga in Wien",
      "113;storniert;Eintrittskarte;Normalpreis;44.85;Netzwerk;;;;;9002;25.10.2026 09:00;21.11.2026 18:00;Aperol Yoga in Wien",
    ].join("\r\n");
    const result = parseBookingExport(text);
    expect(result.platform).toBe("EVENTIM");
    expect(result.bookings).toMatchObject([
      { externalBookingId: "9001", quantity: 2, status: "CONFIRMED", customerName: null },
      { externalBookingId: "9002", quantity: 1, status: "CANCELLED" },
    ]);
    // Every column of every ticket row is kept under its original header.
    expect(result.bookings[0].rawRows.map(row => row.Barcode)).toEqual(["111", "112"]);
    expect(result.bookings[0].rawRows[0]).toMatchObject({ "Bestellnr.": "9001", Ticketpreis: "44.85", Firma: "", Verkaufskanal: "Netzwerk" });
  });

  it("reads Rausgegangen orders from an Excel CSV with refunds", () => {
    const header = "Käufer Vorname;Käufer Nachname;Email Adresse;Summe in € (Brutto);Anzahl Tickets;Eventtitel;Location;Veranstaltungsdatum;Variante;Kaufdatum;Bezahlter Betrag Brutto;Erstattungsdatum;Erstatteter Betrag Brutto;Stripe Charge ID;Ticket IDs";
    const text = [
      header,
      "Ada;-;ada@example.com;78 €;2;Wein Yoga in Frankfurt;Dschungel;28.11.2026 18:00;Matte;07.10.2026 20:27;78 €;;0 €;py_1;bbbbbbbb-1, aaaaaaaa-2",
      "Bo;Beispiel;bo@example.com;39 €;1;Wein Yoga in Frankfurt;Dschungel;28.11.2026 18:00;Matte;07.10.2026 21:00;39 €;08.10.2026;39 €;py_2;",
    ].join("\n");
    const result = parseBookingExport(text);
    expect(result.platform).toBe("RAUSGEGANGEN");
    expect(result.bookings).toMatchObject([
      { externalBookingId: "ticket:aaaaaaaa-2", quantity: 2, status: "CONFIRMED", customerName: "Ada" },
      { externalBookingId: "stripe:py_2", quantity: 1, status: "CANCELLED" },
    ]);
  });

  it("rejects unknown formats with a helpful message", () => {
    expect(() => parseBookingExport("Foo;Bar\n1;2")).toThrow(/nicht erkannt/);
  });
});
