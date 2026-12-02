import { contactableVenueApprovalMember } from "@/lib/venues/approval-members";
import "server-only";

import { getCompanySeries } from "@/lib/event-series/data";

import { getPrisma } from "@/lib/db/prisma";

import { calculateEventCapacity } from "@/lib/events/calculate-event-capacity";

export async function getCompanyEvents(slug: string, seriesId?: string, eventId?: string) {

 const options = await getCompanySeries(slug, false);

 const rows = await getPrisma().event.findMany({ where: { companyId: options.company.id, ...(eventId ? { id: eventId } : {}), ...(seriesId ? { eventSeriesId: seriesId } : {}) }, orderBy: [{ beginsAt: "desc" }, { id: "asc" }], select: {

 eventbriteCapacitySync: { select: { revision: true, syncedRevision: true, lastCapacity: true, lastSyncedAt: true, lastError: true } }, postToEventbrite: true, eventbritePublication: { select: { status: true, externalEventId: true, lastError: true } }, freeCancellationUntilMinutesBeforeStart: true, id: true, number: true, name: true, shortdescription: true, description: true, trainerName: true, imageUrl: true, trainerReminderSentAt: true, venueApproval: { select: { id: true, venueId: true, status: true, updatedAt: true } }, venue: { select: { _count: { select: { staff: { where: contactableVenueApprovalMember } } } } }, trainers: { select: { id: true, trainerId: true, trainer: { select: { firstName: true, lastName: true } }, responseStatus: true, respondedAt: true } }, eventSeriesId: true, venueId: true, beginsAt: true, endsAt: true, maxSeats: true, ticketPrice: true, currency: true, status: true, _count: { select: { bookings: true, platformEvents: true } },

 bookings: { where: { status: "CONFIRMED" }, select: { quantity: true, _count: { select: { tickets: { where: { status: "VALID", checkedInAt: { not: null } } } } } } },

 } });

 const totals = rows.length ? await getPrisma().booking.groupBy({

  by: ["eventId"],

  where: { eventId: { in: rows.map((row) => row.id) }, status: { in: ["CONFIRMED", "PENDING_PAYMENT"] } },

  _sum: { quantity: true },

 }) : [];

 const reserved = new Map(totals.map((total) => [total.eventId, total._sum.quantity ?? 0]));

 return { ...options, events: rows.map(({ bookings, eventbriteCapacitySync, ...r }) => ({ ...r, eventbriteCapacitySync: eventbriteCapacitySync ? { lastCapacity: eventbriteCapacitySync.lastCapacity, lastSyncedAt: eventbriteCapacitySync.lastSyncedAt?.toISOString() ?? null, lastError: eventbriteCapacitySync.lastError, pending: eventbriteCapacitySync.revision !== eventbriteCapacitySync.syncedRevision } : null, purchasedSeats: (bookings ?? []).reduce((sum, booking) => sum + booking.quantity, 0), checkedInSeats: (bookings ?? []).reduce((sum, booking) => sum + booking._count.tickets, 0), trainerReminderSentAt: r.trainerReminderSentAt?.toISOString() ?? null, freeCancellationUntilMinutesBeforeStart: r.freeCancellationUntilMinutesBeforeStart?.toString() ?? "", remainingSeats: r.maxSeats === null ? null : calculateEventCapacity(r.maxSeats, reserved.get(r.id) ?? 0).remainingSeats, shortdescription: r.shortdescription ?? "", description: r.description ?? "", trainerName: r.trainerName ?? "", trainerDisplayName: r.trainers.map(t => `${t.trainer.firstName} ${t.trainer.lastName}`.trim()).filter(Boolean).join(", ") || r.trainerName || "", venueResponse: { id: r.venueApproval?.id ?? null, status: r.venueApproval?.status ?? (!r.venue?._count.staff || ["PUBLISHED", "CANCELLED", "COMPLETED"].includes(r.status) ? "ACCEPTED" as const : "PENDING" as const), updatedAt: r.venueApproval?.updatedAt.toISOString() ?? null, venueId: r.venueId, hasTeam: !!r.venue?._count.staff }, trainerResponses: r.trainers.map(t => ({ ...t, respondedAt: t.respondedAt?.toISOString() ?? null })), trainerIds: r.trainers.map((t) => t.trainerId), eventSeriesId: r.eventSeriesId ?? "", venueId: r.venueId ?? "", ticketPrice: r.ticketPrice?.toFixed(2) ?? "", beginsAt: r.beginsAt?.toISOString() ?? "", endsAt: r.endsAt?.toISOString() ?? "" })) };

}

