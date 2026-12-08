// Platform export profiles. Pure: parse a CSV table into normalized events and bookings.
import { createHash } from "node:crypto";
import type { Platform } from "@prisma/client";
import { BookingImportError, looseKey, readCsvTable, type CsvTable } from "./csv";
import { cleanText, customerEmail, customerName, DEFAULT_TIME_ZONE, isTimeZone, parseAmount, parseLocalDateTime, parseQuantity, wallClock } from "./values";

export type ImportPlatform = Extract<Platform, "EVENTBRITE" | "EVERSPORTS" | "EVENTIM" | "RAUSGEGANGEN">;

export type ImportEventRef = {
  /** Stored as PlatformEvent.externalEventId: the platform's event id, else a name/start key. */
  key: string;
  name: string;
  beginsAt: Date;
  endsAt: Date | null;
  venueName: string | null;
};

export type ImportBooking = {
  line: number;
  eventKey: string;
  externalBookingId: string;
  quantity: number;
  status: "CONFIRMED" | "CANCELLED";
  /** null when the export has no booking date (Eversports). */
  bookedAt: Date | null;
  customerName: string | null;
  customerEmail: string | null;
  /** Every column of the export row(s), keyed by the original header; several rows for Oeticket orders. */
  rawRows: Record<string, string>[];
};

export type ImportIssue = { line: number; kind: "error" | "warning"; message: string };

export type ParsedImport = {
  platform: ImportPlatform;
  label: string;
  rowCount: number;
  events: ImportEventRef[];
  bookings: ImportBooking[];
  issues: ImportIssue[];
};

type Row = CsvTable["rows"][number];
type RowBooking = {
  line: number;
  raw: Record<string, string>;
  event: ImportEventRef;
  /** null: no booking id in the export, a content fingerprint is derived. */
  externalBookingId: string | null;
  quantity: number;
  active: boolean;
  bookedAt: Date | null;
  customerName: string | null;
  customerEmail: string | null;
  partialRefund?: boolean;
};
type RowResult = Omit<RowBooking, "line" | "raw"> | { error: string } | { skip: string };

type Profile = {
  platform: ImportPlatform;
  label: string;
  /** looseKey() of the headers that identify the export. */
  signature: string[];
  row: (values: Record<string, string>) => RowResult;
};

/** Platforms without event ids are matched via name + start; the key is stable across uploads. */
export function nameEventKey(name: string, beginsAt: Date) {
  return `name:${looseKey(name).slice(0, 120)}@${wallClock(beginsAt).slice(0, 16)}`;
}

function eventRef(name: string, beginsAt: Date, endsAt: Date | null, venueName: string | null, externalId?: string): ImportEventRef {
  return { key: externalId ?? nameEventKey(name, beginsAt), name, beginsAt, endsAt, venueName };
}

const cancelledWords = /storn|cancel|refund|erstatt|invalid|ung(?:ü|ue|\W)?ltig|void|deleted|gelöscht|annull/i;

const eventbrite: Profile = {
  platform: "EVENTBRITE",
  label: "Eventbrite",
  signature: ["bestellnummer", "eventid", "eventname", "eventstartdatum", "ticketmenge", "zahlungsstatus"],
  row(v) {
    const orderId = v.bestellnummer;
    const eventId = v.eventid;
    if (!/^\d{1,30}$/.test(orderId ?? "")) return { error: "Bestellnummer fehlt oder ist ungültig." };
    if (!/^\d{1,30}$/.test(eventId ?? "")) return { error: "Event-ID fehlt oder ist ungültig." };
    const zone = v.zeitzonedesevents && isTimeZone(v.zeitzonedesevents) ? v.zeitzonedesevents : DEFAULT_TIME_ZONE;
    const name = cleanText(v.eventname, 300);
    const beginsAt = parseLocalDateTime(v.eventstartdatum ?? "", zone, v.eventstartuhrzeit);
    if (!name || !beginsAt) return { error: "Eventname oder Event-Startdatum fehlt bzw. ist ungültig." };
    const quantity = parseQuantity(v.ticketmenge ?? "");
    if (!quantity) return { error: "Ticketmenge fehlt oder ist ungültig." };
    const status = v.zahlungsstatus ?? "";
    let active: boolean;
    if (cancelledWords.test(status)) active = false;
    else if (/complete|abgeschlossen|free|kostenlos|paid|bezahlt|manual|manuell/i.test(status)) active = true;
    else if (/pending|ausstehend|unpaid|unbezahlt/i.test(status)) return { skip: `Zahlung ausstehend („${status.slice(0, 40)}“) – nicht importiert.` };
    else return { error: `Unbekannter Zahlungsstatus „${status.slice(0, 40)}“.` };
    return {
      event: eventRef(name, beginsAt, null, cleanText(v.veranstaltungsort, 200), eventId),
      externalBookingId: orderId, quantity, active,
      bookedAt: parseLocalDateTime(v.datumderbestellung ?? "", zone),
      customerName: customerName(v.vornamekufer, v.nachnamekufer), customerEmail: customerEmail(v.kuferemail),
    };
  },
};

const eversports: Profile = {
  platform: "EVERSPORTS",
  label: "Eversports",
  signature: ["beginn", "ende", "aktivitt", "vorname", "nachname", "email", "produkt"],
  row(v) {
    const name = cleanText(v.aktivitt, 300);
    const beginsAt = parseLocalDateTime(v.beginn ?? "");
    if (!name || !beginsAt) return { error: "Aktivität oder Beginn fehlt bzw. ist ungültig." };
    const endsAt = parseLocalDateTime(v.ende ?? "");
    const email = customerEmail(v.email);
    const person = customerName(v.vorname, v.nachname);
    if (!email && !person) return { error: "Teilnehmer ohne Name und E-Mail-Adresse." };
    // One row per participant; Eversports exports no order number.
    return {
      event: eventRef(name, beginsAt, endsAt && endsAt > beginsAt ? endsAt : null, cleanText(v.ort, 200)),
      externalBookingId: null, quantity: 1, active: true, bookedAt: null,
      customerName: person, customerEmail: email,
    };
  },
};

const oeticket: Profile = {
  platform: "EVENTIM",
  label: "Oeticket (Eventim)",
  signature: ["barcode", "status", "bestellnr", "buchungsdatum", "eventdatum", "event"],
  row(v) {
    const orderId = cleanText(v.bestellnr, 100);
    if (!orderId) return { error: "Bestellnummer fehlt." };
    const name = cleanText(v.event, 300);
    const beginsAt = parseLocalDateTime(v.eventdatum ?? "");
    if (!name || !beginsAt) return { error: "Event oder Eventdatum fehlt bzw. ist ungültig." };
    const status = (v.status ?? "").trim();
    let active: boolean;
    if (/^(valid|gültig|g\W?ltig|ok|aktiv|active)$/i.test(status)) active = true;
    else if (cancelledWords.test(status)) active = false;
    else return { error: `Unbekannter Ticketstatus „${status.slice(0, 40)}“.` };
    // One row per ticket (barcode); rows are grouped by order number below.
    return {
      event: eventRef(name, beginsAt, null, null), externalBookingId: orderId, quantity: 1, active,
      bookedAt: parseLocalDateTime(v.buchungsdatum ?? ""),
      customerName: customerName(v.vorname, v.nachname), customerEmail: customerEmail(v.email),
    };
  },
};

const rausgegangen: Profile = {
  platform: "RAUSGEGANGEN",
  label: "Rausgegangen",
  signature: ["emailadresse", "anzahltickets", "eventtitel", "veranstaltungsdatum", "kaufdatum"],
  row(v) {
    const name = cleanText(v.eventtitel, 300);
    const beginsAt = parseLocalDateTime(v.veranstaltungsdatum ?? "");
    if (!name || !beginsAt) return { error: "Eventtitel oder Veranstaltungsdatum fehlt bzw. ist ungültig." };
    const quantity = parseQuantity(v.anzahltickets ?? "");
    if (!quantity) return { error: "Anzahl Tickets fehlt oder ist ungültig." };
    const ticketIds = (v.ticketids ?? "").split(/[,;\s]+/).filter(id => /^[\w-]{6,100}$/.test(id)).sort();
    const reference = ticketIds[0] ? `ticket:${ticketIds[0]}`
      : [["externeid", "ext"], ["stripechargeid", "stripe"], ["transaktionsnummerpaypal", "paypal"], ["transaktionsnummercodekarussell", "ck"], ["sumuptransaktionid", "sumup"]]
        .map(([column, prefix]) => { const value = cleanText(v[column], 120); return value ? `${prefix}:${value}` : null; }).find(Boolean) ?? null;
    const paid = parseAmount(v.bezahlterbetragbrutto ?? "") ?? parseAmount(v.summeinbrutto ?? "") ?? 0;
    const refunded = parseAmount(v.erstatteterbetragbrutto ?? "") ?? 0;
    const refundedFully = refunded > 0 && refunded >= paid - 0.005;
    return {
      event: eventRef(name, beginsAt, null, cleanText(v.location, 200)),
      externalBookingId: reference, quantity, active: !refundedFully,
      bookedAt: parseLocalDateTime(v.kaufdatum ?? ""),
      customerName: customerName(v.kufervorname, v.kufernachname), customerEmail: customerEmail(v.emailadresse),
      ...(refunded > 0 && !refundedFully ? { partialRefund: true } : {}),
    };
  },
};

export const importProfiles = [eventbrite, eversports, oeticket, rausgegangen];

export function detectProfile(headers: string[]): Profile {
  const keys = new Set(headers.map(looseKey));
  const profile = importProfiles.find(candidate => candidate.signature.every(key => keys.has(key)));
  if (!profile) throw new BookingImportError(`Das Dateiformat wurde nicht erkannt. Unterstützt werden CSV-Exporte von ${importProfiles.map(item => item.label).join(", ")}.`);
  return profile;
}

function fingerprint(platform: string, row: Omit<RowBooking, "line" | "raw">, occurrence: number) {
  const hash = createHash("sha256").update(JSON.stringify([platform, row.event.key, row.customerEmail, row.customerName ? looseKey(row.customerName) : null, occurrence])).digest("hex");
  return `fp:${hash.slice(0, 40)}`;
}

export function parseBookingExport(text: string): ParsedImport {
  const table = readCsvTable(text);
  const profile = detectProfile(table.headers);
  const issues: ImportIssue[] = [];
  const rows: RowBooking[] = [];
  const occurrences = new Map<string, number>();
  for (const { line, values, raw } of table.rows as Row[]) {
    const result = profile.row(values);
    if ("error" in result) { issues.push({ line, kind: "error", message: result.error }); continue; }
    if ("skip" in result) { issues.push({ line, kind: "warning", message: result.skip }); continue; }
    if (result.partialRefund) issues.push({ line, kind: "warning", message: "Teilerstattung: Die Buchung bleibt bestätigt. Bitte die Platzanzahl prüfen." });
    if (result.bookedAt === null && profile.platform !== "EVERSPORTS") issues.push({ line, kind: "warning", message: "Buchungsdatum fehlt oder ist ungültig; es wird das Importdatum verwendet." });
    if (!result.externalBookingId) {
      // Identical participants in one file stay separate, and re-uploads match them again.
      const base = fingerprint(profile.platform, result, 0);
      const occurrence = occurrences.get(base) ?? 0;
      occurrences.set(base, occurrence + 1);
      result.externalBookingId = fingerprint(profile.platform, result, occurrence);
    }
    rows.push({ ...result, line, raw });
  }

  // Several rows of one order (Oeticket: one row per ticket) become one booking.
  const groups = new Map<string, RowBooking[]>();
  for (const row of rows) {
    const group = groups.get(row.externalBookingId!) ?? [];
    group.push(row); groups.set(row.externalBookingId!, group);
  }
  const events = new Map<string, ImportEventRef>();
  const bookings: ImportBooking[] = [];
  for (const [externalBookingId, group] of groups) {
    const [first] = group;
    if (group.some(row => row.event.key !== first.event.key)) {
      issues.push({ line: first.line, kind: "error", message: `Buchung ${externalBookingId} verweist auf mehrere Events und wird nicht importiert.` });
      continue;
    }
    const active = group.filter(row => row.active);
    const dates = group.map(row => row.bookedAt).filter((date): date is Date => !!date).sort((a, b) => a.getTime() - b.getTime());
    events.set(first.event.key, events.get(first.event.key) ?? first.event);
    bookings.push({
      line: first.line, eventKey: first.event.key, externalBookingId,
      quantity: (active.length ? active : group).reduce((sum, row) => sum + row.quantity, 0),
      status: active.length ? "CONFIRMED" : "CANCELLED",
      bookedAt: dates[0] ?? null,
      customerName: group.map(row => row.customerName).find(Boolean) ?? null,
      customerEmail: group.map(row => row.customerEmail).find(Boolean) ?? null,
      rawRows: group.map(row => row.raw),
    });
  }
  if (!bookings.length && !issues.length) throw new BookingImportError("Die Datei enthält keine Buchungen.");
  return {
    platform: profile.platform, label: profile.label, rowCount: table.rows.length,
    events: [...events.values()].sort((a, b) => a.beginsAt.getTime() - b.beginsAt.getTime() || a.name.localeCompare(b.name, "de")),
    bookings, issues: issues.sort((a, b) => a.line - b.line),
  };
}
