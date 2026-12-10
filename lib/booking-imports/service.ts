import "server-only";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { auth } from "@/auth";
import { getPrisma } from "@/lib/db/prisma";
import { requireCompanyAccess, MemberAccessError } from "@/lib/companies/members";
import { upsertExternalBookingInTransaction } from "@/lib/bookings/upsert-external-booking";
import { initializeVenueApprovals } from "@/lib/venues/confirmation";
import { BookingImportError, decodeCsvBytes, looseKey } from "./csv";
import { parseBookingExport, type ImportEventRef, type ImportIssue, type ImportPlatform, type ParsedImport } from "./profiles";
import { wallClock } from "./values";

// PrismaClient is assignable to TransactionClient; a union would break Prisma's overloads.
type Db = Prisma.TransactionClient;

export type ExistingBooking = {
  eventId: string | null;
  quantity: number;
  status: string;
  customerName: string | null;
  customerEmail: string | null;
  bookedAt: string;
  /** Set when the import must not touch this booking. */
  blocked: string | null;
};

export type PreviewBooking = {
  line: number;
  externalBookingId: string;
  quantity: number;
  status: "CONFIRMED" | "CANCELLED";
  bookedAt: string | null;
  customerName: string | null;
  customerEmail: string | null;
  existing: ExistingBooking | null;
};

export type CandidateEvent = { id: string; name: string; beginsAt: string | null; status: string; venueName: string | null };

export type PreviewEvent = {
  key: string;
  name: string;
  beginsAt: string;
  endsAt: string | null;
  venueName: string | null;
  match: { kind: "mapped" | "exact"; eventId: string } | null;
  /** Ordered: same start first, then same day. */
  suggestionIds: string[];
  /** Earlier imports of this platform for the matched event that are missing from the file. */
  missingCount: number;
  bookings: PreviewBooking[];
};

export type ImportPreview = {
  platform: ImportPlatform;
  label: string;
  fileName: string;
  rowCount: number;
  issues: ImportIssue[];
  events: PreviewEvent[];
  candidates: CandidateEvent[];
};

export const decisionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("import") }),
  z.object({ action: z.literal("assign"), eventId: z.string().min(1).max(191) }),
  z.object({ action: z.literal("create") }),
  z.object({ action: z.literal("skip") }),
]);
export type EventDecision = z.infer<typeof decisionSchema>;
export const decisionsSchema = z.record(z.string().max(400), decisionSchema);

export type ImportResult = {
  importNumber: number;
  created: number; updated: number; unchanged: number; conflicts: number;
  skippedEvents: number; createdEvents: number; linkedEvents: number; rowErrors: number;
};

/**
 * Name/start keys are only unique within one company; the platform's own
 * event ids (Eventbrite) are global and stay compatible with the API import.
 */
export function storedEventKey(companyId: string, key: string) {
  return key.startsWith("name:") ? `${key}|${companyId}` : key;
}

async function readUpload(file: unknown) {
  if (!(file instanceof File) || !file.size) throw new BookingImportError("Bitte eine CSV-Datei auswählen.");
  if (!/\.(csv|txt)$/i.test(file.name)) throw new BookingImportError("Bitte eine CSV-Datei hochladen. Excel-Dateien vorher als CSV speichern.");
  const decoded = decodeCsvBytes(new Uint8Array(await file.arrayBuffer()));
  return { fileName: file.name.slice(0, 200), fileSize: file.size, parsed: parseBookingExport(decoded.text) };
}

function chunks<T>(items: T[], size = 1000) {
  const result: T[][] = [];
  for (let index = 0; index < items.length; index += size) result.push(items.slice(index, index + size));
  return result;
}

const sameMinute = (a: Date, b: Date) => Math.floor(a.getTime() / 60_000) === Math.floor(b.getTime() / 60_000);

function similarity(a: string, b: string) {
  const left = new Set(a.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1));
  const right = new Set(b.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word => word.length > 1));
  return [...left].filter(word => right.has(word)).length / Math.max(1, Math.max(left.size, right.size));
}

/** Everything the preview and the commit need, read with the same client (inside the commit transaction). */
async function loadContext(db: Db, companyId: string, parsed: ParsedImport) {
  const { platform } = parsed;
  const keys = parsed.events.map(event => storedEventKey(companyId, event.key));
  const mappings = keys.length ? await db.platformEvent.findMany({ where: { platform, externalEventId: { in: keys } }, select: { externalEventId: true, eventId: true, event: { select: { companyId: true } } } }) : [];
  const mappingByKey = new Map(mappings.map(mapping => [mapping.externalEventId, mapping]));

  const times = parsed.events.map(event => event.beginsAt.getTime());
  const window = 45 * 86_400_000;
  // Assignable: everything from 45 days before the earliest exported start onwards
  // (all future events included), plus drafts without a date yet.
  const events = times.length ? await db.event.findMany({
    where: { companyId, OR: [{ beginsAt: { gte: new Date(Math.min(...times) - window) } }, { beginsAt: null }] },
    select: { id: true, name: true, beginsAt: true, status: true, venue: { select: { name: true } }, platformEvents: { where: { platform: "EVENTBRITE" }, select: { externalEventId: true } } },
    orderBy: [{ beginsAt: "asc" }, { id: "asc" }], take: 2000,
  }) : [];
  const mappedIds = mappings.filter(mapping => mapping.event.companyId === companyId).map(mapping => mapping.eventId).filter(id => !events.some(event => event.id === id));
  const mappedEvents = mappedIds.length ? await db.event.findMany({ where: { id: { in: mappedIds }, companyId }, select: { id: true, name: true, beginsAt: true, status: true, venue: { select: { name: true } }, platformEvents: { where: { platform: "EVENTBRITE" }, select: { externalEventId: true } } } }) : [];
  const companyEvents = [...events, ...mappedEvents];

  const ids = parsed.bookings.map(booking => booking.externalBookingId);
  const existingRows = (await Promise.all(chunks(ids).map(part => db.booking.findMany({ where: { platform, externalBookingId: { in: part } }, select: {
      externalBookingId: true, eventId: true, quantity: true, status: true, customerName: true, customerEmail: true, bookedAt: true,
      event: { select: { companyId: true } }, price: { select: { bookingId: true } }, payment: { select: { id: true } },
      voucherRedemption: { select: { id: true } }, voucherBalanceUses: { select: { id: true }, take: 1 },
      tickets: { select: { id: true }, take: 1 }, cancellationRequests: { where: { status: { in: ["PENDING", "APPROVED"] } }, select: { id: true }, take: 1 },
    } })))).flat();
  const existing = new Map<string, ExistingBooking>(existingRows.map(row => {
    const foreign = row.event.companyId !== companyId;
    // Mirrors the guards of upsertExternalBookingInTransaction, so one blocked booking cannot fail the whole import.
    const blocked = foreign ? "Die Buchungsnummer ist bereits anderweitig vergeben."
      : row.price || row.payment || row.voucherRedemption || row.voucherBalanceUses.length ? "Die Buchung hat Preis-, Zahlungs- oder Gutscheinhistorie."
      : row.cancellationRequests.length ? "Die Buchung hat einen offenen Stornierungsvorgang."
      : row.tickets.length ? "Für die Buchung wurden lokal Tickets ausgestellt." : null;
    return [row.externalBookingId!, {
      eventId: foreign ? null : row.eventId, quantity: row.quantity, status: row.status,
      customerName: foreign ? null : row.customerName, customerEmail: foreign ? null : row.customerEmail,
      bookedAt: row.bookedAt.toISOString(), blocked,
    }];
  }));
  return { mappingByKey, companyEvents, existing };
}

type Context = Awaited<ReturnType<typeof loadContext>>;

function matchEvent(companyId: string, platform: ImportPlatform, ref: ImportEventRef, context: Context): Pick<PreviewEvent, "match" | "suggestionIds"> & { foreignMapping: boolean } {
  const mapping = context.mappingByKey.get(storedEventKey(companyId, ref.key));
  if (mapping) {
    if (mapping.event.companyId !== companyId) return { match: null, suggestionIds: [], foreignMapping: true };
    return { match: { kind: "mapped", eventId: mapping.eventId }, suggestionIds: [], foreignMapping: false };
  }
  // An Eventbrite event id may link to at most one local event (the API import relies on it).
  const usable = context.companyEvents.filter(event => platform !== "EVENTBRITE" || !event.platformEvents.length);
  const name = looseKey(ref.name);
  const exact = usable.filter(event => event.beginsAt && sameMinute(event.beginsAt, ref.beginsAt) && looseKey(event.name) === name);
  if (exact.length === 1) return { match: { kind: "exact", eventId: exact[0].id }, suggestionIds: [], foreignMapping: false };
  const day = wallClock(ref.beginsAt).slice(0, 10);
  const suggestionIds = usable
    .filter(event => event.beginsAt && wallClock(event.beginsAt).slice(0, 10) === day)
    .map(event => ({ id: event.id, score: (sameMinute(event.beginsAt!, ref.beginsAt) ? 2 : 0) + similarity(event.name, ref.name) }))
    .sort((a, b) => b.score - a.score).map(item => item.id);
  return { match: null, suggestionIds, foreignMapping: false };
}

async function missingCounts(db: Db, platform: ImportPlatform, parsed: ParsedImport, eventIds: Map<string, string>) {
  const result = new Map<string, number>();
  for (const [key, eventId] of eventIds) {
    const present = parsed.bookings.filter(booking => booking.eventKey === key).map(booking => booking.externalBookingId);
    result.set(key, await db.booking.count({ where: { eventId, platform, status: "CONFIRMED", externalBookingId: { notIn: present } } }));
  }
  return result;
}

export async function analyzeBookingImport(slug: string, file: unknown): Promise<ImportPreview> {
  const { company } = await requireCompanyAccess(slug);
  const { fileName, parsed } = await readUpload(file);
  const db = getPrisma();
  const context = await loadContext(db, company.id, parsed);
  const issues = [...parsed.issues];
  const matches = new Map(parsed.events.map(ref => [ref.key, matchEvent(company.id, parsed.platform, ref, context)]));
  for (const ref of parsed.events) if (matches.get(ref.key)!.foreignMapping) {
    issues.push({ line: parsed.bookings.find(booking => booking.eventKey === ref.key)?.line ?? 0, kind: "error", message: `Das Plattform-Event „${ref.name}“ ist bereits einer anderen Company zugeordnet und wird übersprungen.` });
  }
  const matched = new Map([...matches].filter(([, value]) => value.match).map(([key, value]) => [key, value.match!.eventId]));
  const missing = await missingCounts(db, parsed.platform, parsed, matched);
  const events: PreviewEvent[] = parsed.events.filter(ref => !matches.get(ref.key)!.foreignMapping).map(ref => {
    const { match, suggestionIds } = matches.get(ref.key)!;
    return {
      key: ref.key, name: ref.name, beginsAt: ref.beginsAt.toISOString(), endsAt: ref.endsAt?.toISOString() ?? null, venueName: ref.venueName,
      match, suggestionIds, missingCount: missing.get(ref.key) ?? 0,
      bookings: parsed.bookings.filter(booking => booking.eventKey === ref.key).map(booking => ({
        line: booking.line, externalBookingId: booking.externalBookingId, quantity: booking.quantity, status: booking.status,
        bookedAt: booking.bookedAt?.toISOString() ?? null, customerName: booking.customerName, customerEmail: booking.customerEmail,
        existing: context.existing.get(booking.externalBookingId) ?? null,
      })),
    };
  });
  return {
    platform: parsed.platform, label: parsed.label, fileName, rowCount: parsed.rowCount, issues, events,
    candidates: context.companyEvents.map(event => ({ id: event.id, name: event.name, beginsAt: event.beginsAt?.toISOString() ?? null, status: event.status, venueName: event.venue?.name ?? null })),
  };
}

export async function commitBookingImport(slug: string, file: unknown, rawDecisions: unknown): Promise<ImportResult> {
  const { company } = await requireCompanyAccess(slug);
  const actorId = (await auth())?.user?.id;
  if (!actorId) throw new MemberAccessError("UNAUTHENTICATED");
  const decisions = decisionsSchema.safeParse(rawDecisions);
  if (!decisions.success) throw new BookingImportError("Die Auswahl ist ungültig. Bitte die Vorschau neu laden.");
  // The file is parsed again: the server never trusts preview data sent by the browser.
  const { fileName, fileSize, parsed } = await readUpload(file);
  const { platform } = parsed;
  return getPrisma().$transaction(async tx => {
    const context = await loadContext(tx, company.id, parsed);
    // Protocol entry first, so every written booking can reference it; counts are filled in at the end.
    const protocol = await tx.bookingImport.create({ data: { companyId: company.id, createdById: actorId, platform, fileName, fileSize, rowCount: parsed.rowCount }, select: { id: true, number: true } });
    const result: ImportResult = { importNumber: protocol.number, created: 0, updated: 0, unchanged: 0, conflicts: 0, skippedEvents: 0, createdEvents: 0, linkedEvents: 0, rowErrors: parsed.issues.filter(issue => issue.kind === "error").length };
    const importedAt = new Date();
    for (const ref of parsed.events) {
      const { match, foreignMapping } = matchEvent(company.id, platform, ref, context);
      // Events mapped by another company are never offered in the preview.
      if (foreignMapping) { result.skippedEvents++; continue; }
      const decision = decisions.data[ref.key];
      if (!decision) throw new BookingImportError(`Für „${ref.name}“ fehlt eine Entscheidung. Bitte die Vorschau neu laden.`);
      if (decision.action === "skip") { result.skippedEvents++; continue; }
      let eventId: string;
      if (match) {
        if (decision.action !== "import") throw new BookingImportError(`„${ref.name}“ wurde inzwischen einem Event zugeordnet. Bitte die Vorschau neu laden.`);
        eventId = match.eventId;
      } else if (decision.action === "assign") {
        const target = await tx.event.findFirst({ where: { id: decision.eventId, companyId: company.id }, select: { id: true, name: true, platformEvents: { where: { platform: "EVENTBRITE" }, select: { id: true } } } });
        if (!target) throw new BookingImportError(`Das gewählte Event für „${ref.name}“ existiert nicht mehr.`);
        if (platform === "EVENTBRITE" && target.platformEvents.length) throw new BookingImportError(`„${target.name}“ ist bereits mit einem anderen Eventbrite-Event verknüpft.`);
        eventId = target.id;
      } else if (decision.action === "create") {
        const created = await tx.event.create({ data: {
          name: ref.name, beginsAt: ref.beginsAt, endsAt: ref.endsAt, status: "DRAFT", companyId: company.id, createdById: actorId,
        }, select: { id: true } });
        await initializeVenueApprovals(tx, [created.id]);
        await tx.note.create({ data: { eventId: created.id, authorId: actorId, visibility: "COMPANY",
          body: `Automatisch durch den Buchungsimport angelegt (${parsed.label}, Datei „${fileName}“).${ref.venueName ? ` Ort laut Export: ${ref.venueName}.` : ""} Bitte Ort, Trainer, Plätze und Preis ergänzen.` } });
        eventId = created.id;
        result.createdEvents++;
      } else throw new BookingImportError(`Für „${ref.name}“ wurde kein passendes Event gefunden. Bitte die Vorschau neu laden.`);

      if (match?.kind !== "mapped") {
        // Remember the decision: the next upload of this platform finds the event without asking.
        await tx.platformEvent.create({ data: { platform, externalEventId: storedEventKey(company.id, ref.key), eventId, syncStatus: "DISABLED" } });
        result.linkedEvents++;
      }

      for (const booking of parsed.bookings.filter(item => item.eventKey === ref.key)) {
        const before = context.existing.get(booking.externalBookingId);
        if (before && (before.blocked || before.eventId !== eventId)) { result.conflicts++; continue; }
        const bookedAt = booking.bookedAt ?? (before ? new Date(before.bookedAt) : importedAt);
        await upsertExternalBookingInTransaction(tx, {
          eventId, platform, externalBookingId: booking.externalBookingId, quantity: booking.quantity, status: booking.status, bookedAt,
          customerName: booking.customerName, customerEmail: booking.customerEmail,
          importData: { platform, rows: booking.rawRows }, importId: protocol.id,
        }, { notifyCompany: false, requireNoTickets: true });
        if (!before) result.created++;
        else if (before.quantity !== booking.quantity || before.status !== booking.status || before.customerName !== booking.customerName || before.customerEmail !== booking.customerEmail || before.bookedAt !== bookedAt.toISOString()) result.updated++;
        else result.unchanged++;
      }
    }
    await tx.bookingImport.update({ where: { id: protocol.id }, data: {
      createdCount: result.created, updatedCount: result.updated, unchangedCount: result.unchanged, conflictCount: result.conflicts,
      rowErrorCount: result.rowErrors, skippedEvents: result.skippedEvents, createdEvents: result.createdEvents, linkedEvents: result.linkedEvents,
    } });
    return result;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 60_000, maxWait: 10_000 });
}

export type BookingImportLogEntry = {
  id: string; number: number; platform: string; fileName: string; rowCount: number; createdAt: string; createdBy: string;
  createdCount: number; updatedCount: number; unchangedCount: number; conflictCount: number; rowErrorCount: number;
  skippedEvents: number; createdEvents: number;
};

export async function listBookingImports(slug: string, take = 50): Promise<BookingImportLogEntry[]> {
  const { company } = await requireCompanyAccess(slug);
  const rows = await getPrisma().bookingImport.findMany({
    where: { companyId: company.id }, orderBy: [{ createdAt: "desc" }, { id: "asc" }], take,
    select: { id: true, number: true, platform: true, fileName: true, rowCount: true, createdAt: true, createdCount: true, updatedCount: true, unchangedCount: true,
      conflictCount: true, rowErrorCount: true, skippedEvents: true, createdEvents: true, createdBy: { select: { name: true, email: true } } },
  });
  return rows.map(({ createdBy, createdAt, ...row }) => ({ ...row, createdAt: createdAt.toISOString(), createdBy: createdBy.name || createdBy.email || "Unbekannt" }));
}

export function bookingImportErrorMessage(error: unknown) {
  if (error instanceof BookingImportError || error instanceof MemberAccessError) return error.message;
  if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2034", "P2002"].includes(error.code)) return "Buchungen oder Zuordnungen wurden gleichzeitig geändert. Es wurde nichts importiert. Bitte erneut versuchen.";
  return "Der Import konnte nicht gespeichert werden. Es wurde nichts importiert.";
}
