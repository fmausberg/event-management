import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getMyEvents } from "@/lib/account/events";
import Page from "@/app/account/eventmanagement/page";
import { buildNavigation } from "@/lib/navigation/model";
import { groupAssignedEvents } from "@/lib/account/events-presentation";
import LegacyEventsPage from "@/app/account/events/page";
import { redirect } from "next/navigation";

const { auth, db } = vi.hoisted(() => ({ auth: vi.fn(), db: { user: { findUnique: vi.fn() }, event: { findMany: vi.fn() } } }));
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(() => { throw new Error("LOGIN"); }) }));
const event = { id: "event-1", name: "Yoga", beginsAt: new Date("2026-10-15T10:00:00Z"), endsAt: new Date("2026-10-15T11:00:00Z"), status: "PUBLISHED", company: { name: "Studio", slug: "studio" }, venue: null, staff: [], trainers: [], bookings: [], venueId: null, venueApproval: null, updatedAt: new Date("2026-10-01T10:00:00Z") };
const ownTrainer = (id: string) => ({ id, responseStatus: "ACCEPTED", trainer: { userId: "me", firstName: "Ada", lastName: "Lovelace" } });
const confirmedBookings = [{ _count: { tickets: 2 } }];
beforeEach(() => {
  vi.resetAllMocks(); auth.mockResolvedValue({ user: { id: "me" } });
  db.user.findUnique.mockResolvedValue({ id: "me", email: "ada@example.com" }); db.event.findMany.mockResolvedValue([]);
});
it("redirects the former account events route", () => {
  expect(LegacyEventsPage).toThrow("LOGIN");
  expect(redirect).toHaveBeenCalledWith("/account/eventmanagement");
});

it("keeps events current until their end, even with a past start or completed status", () => {
  const now = new Date("2026-11-02T10:00Z");
  const groups = groupAssignedEvents([
    { ...event, id: "ongoing", status: "COMPLETED", beginsAt: new Date("2026-11-02T09:00Z"), endsAt: new Date("2026-11-02T11:00Z") },
    { ...event, id: "no-end", beginsAt: new Date("2020-01-01T10:00Z"), endsAt: null },
    { ...event, id: "ended", beginsAt: new Date("2026-11-02T09:00Z"), endsAt: now },
  ], now);
  expect(groups.upcoming.map(row => row.id)).toEqual(["no-end", "ongoing"]);
  expect(groups.past.map(row => row.id)).toEqual(["ended"]);
});
it("shows the personal assignments menu entry without requiring a company or admin role", () => {
  const navigation = buildNavigation({ name: "Ada", email: "ada@example.com", role: "USER", memberships: [] }, true);
  expect(navigation.groups[0].items).toContainEqual({ label: "Meine Einsätze", href: "/account/eventmanagement", icon: "briefcase" });
  const withoutAssignment = buildNavigation({ name: "Ada", email: "ada@example.com", role: "USER", memberships: [] }, false);
  expect(withoutAssignment.groups[0].items.map(item => item.href)).not.toContain("/account/eventmanagement");
});
it("redirects guests and deleted accounts before querying events", async () => {
  auth.mockResolvedValue(null); await expect(getMyEvents()).rejects.toThrow("LOGIN");
  expect(db.user.findUnique).not.toHaveBeenCalled(); expect(db.event.findMany).not.toHaveBeenCalled();
  auth.mockResolvedValue({ user: { id: "deleted" } }); db.user.findUnique.mockResolvedValue(null);
  await expect(getMyEvents()).rejects.toThrow("LOGIN"); expect(db.event.findMany).not.toHaveBeenCalled();
});
it("limits the query to own staff or linked trainer assignments, never bookings", async () => {
  await getMyEvents();
  const query = db.event.findMany.mock.calls[0][0];
  expect(query.orderBy).toEqual([{ beginsAt: { sort: "asc", nulls: "last" } }, { id: "asc" }]);
  const ownStaff = { userId: "me" }, ownTrainer = { trainer: { OR: [{ userId: "me" }] } };
  // Pure venue staff only see an event once no trainer assignment is still unaccepted.
  const venueAfterTrainers = { venue: { staff: { some: ownStaff } }, trainers: { none: { responseStatus: { not: "ACCEPTED" } } } };
  expect(query.where).toEqual({ OR: [
    { status: "PENDING_TRAINER_CONFIRMATION", trainers: { some: ownTrainer } },
    { status: "PENDING_VENUE_CONFIRMATION", OR: [{ trainers: { some: ownTrainer } }, venueAfterTrainers] },
    { status: { in: ["PUBLISHED", "CANCELLED", "COMPLETED"] }, OR: [{ staff: { some: ownStaff } }, venueAfterTrainers, { trainers: { some: ownTrainer } }] },
  ] });
  expect(JSON.stringify(query.where)).not.toContain("booking");
  expect(query.select.staff).toEqual({ where: { userId: "me" }, select: { id: true }, take: 1 });
  expect(query.select.venue).toEqual({ select: { id: true, name: true, staff: { where: { userId: "me" }, select: { id: true }, take: 1 } } });
  // Bookings are only counted for the ticket action; no customer data is selected.
  expect(query.select.bookings).toEqual({ where: { status: "CONFIRMED" }, select: { _count: { select: { tickets: { where: { status: "VALID" } } } } } });
  expect(query.select.trainers).toEqual({ select: { id: true, responseStatus: true, trainer: { select: { userId: true, firstName: true, lastName: true } } } });
});
it("exposes only own trainer assignments and co-trainer names, not other trainers' accounts", async () => {
  db.event.findMany.mockResolvedValue([{ ...event, trainers: [ownTrainer("mine"), { id: "foreign", responseStatus: "PENDING", trainer: { userId: "other-user", firstName: "Grace", lastName: "Hopper" } }], bookings: confirmedBookings }]);
  const [row] = await getMyEvents();
  expect(row.trainerAssignments).toEqual([{ id: "mine", responseStatus: "ACCEPTED" }]);
  expect(row.trainerDisplayName).toBe("Ada Lovelace, Grace Hopper");
  expect(row).not.toHaveProperty("trainers"); expect(row).not.toHaveProperty("bookings");
  expect(JSON.stringify(row)).not.toContain("other-user");
  expect(row.confirmedBookingCount).toBe(1); expect(row.validTicketCount).toBe(2);
});
it.each([
  [{ staff: [{ id: "private-staff" }] }, "Veranstaltungsteam"],
  [{ trainers: [ownTrainer("private-trainer")] }, "Trainer"],
  [{ venue: { name: "Hall", staff: [{ id: "private-staff" }] } }, "Ortsteam"],
])("shows staff role and ticket management for %j", async (relations, role) => {
  db.event.findMany.mockResolvedValue([{ ...event, bookings: confirmedBookings, ...relations }]);
  expect((await getMyEvents())[0].roles).toEqual([role]);
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain('href="/company/studio/events/event-1/tickets"');
  expect(html).not.toContain("private-staff");
  expect(html).not.toContain("private-trainer");
  expect(html).toContain(role);
  expect(html).not.toContain("Teilnehmer");
});
it("combines staff and trainer roles in a single row", async () => {
  db.event.findMany.mockResolvedValue([{ ...event, staff: [{ id: "s" }], trainers: [ownTrainer("t")], venue: { name: "Hall", staff: [{ id: "v" }] } }]);
  expect((await getMyEvents())[0].roles).toEqual(["Veranstaltungsteam", "Ortsteam", "Trainer"]);
  const html = renderToStaticMarkup(await Page());
  expect(html.match(/<tr/g)).toHaveLength(2);
  expect(html).toContain('href="/events/studio/event-1"');
});
it("renders a staff-specific empty state", async () => {
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain("Veranstaltungsverwaltung");
  expect(html).toContain("Hier erscheinen Veranstaltungen, denen du als Veranstaltungsteam, Ortsteam oder Trainer zugeordnet bist");
  expect(html).not.toContain("<table");
  expect(html).not.toContain("Ticketverwaltung");
});

it("groups ongoing and upcoming assignments in chronological order, with past events newest first", () => {
  const now = new Date("2026-11-02T10:00Z");
  const items = [
    { ...event, id: "later", beginsAt: new Date("2026-12-01T10:00Z"), endsAt: null },
    { ...event, id: "old", beginsAt: new Date("2026-09-01T10:00Z"), endsAt: new Date("2026-09-01T11:00Z") },
    { ...event, id: "unknown", beginsAt: null, endsAt: null },
    { ...event, id: "next", beginsAt: new Date("2026-11-03T10:00Z"), endsAt: null },
    { ...event, id: "ongoing", beginsAt: new Date("2026-11-02T09:00Z"), endsAt: new Date("2026-11-02T11:00Z") },
    { ...event, id: "recent", beginsAt: new Date("2026-11-01T10:00Z"), endsAt: new Date("2026-11-01T11:00Z") },
    { ...event, id: "completed", status: "COMPLETED", beginsAt: null, endsAt: null },
  ];
  const groups = groupAssignedEvents(items, now);
  expect(groups.upcoming.map(row => row.id)).toEqual(["ongoing", "next", "later", "completed", "unknown"]);
  expect(groups.past.map(row => row.id)).toEqual(["recent", "old"]);
  expect(items[0].id).toBe("later");
});

it("renders separate expandable lists with future events soonest first", async () => {
  db.event.findMany.mockResolvedValue([
    { ...event, id: "later", name: "Later event", beginsAt: new Date("2099-12-01T10:00Z"), endsAt: null },
    { ...event, id: "old", name: "Past event", beginsAt: new Date("2020-01-01T10:00Z"), endsAt: new Date("2020-01-01T11:00Z"), bookings: confirmedBookings },
    { ...event, id: "next", name: "Next event", beginsAt: new Date("2099-01-01T10:00Z"), endsAt: null },
  ]);
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain("Account / Veranstaltungsverwaltung");
  const upcoming = html.match(/<details[^>]*aria-label="Kommende Veranstaltungen"[\s\S]*?<\/details>/)![0];
  const past = html.match(/<details[^>]*aria-label="Vergangene Veranstaltungen"[\s\S]*?<\/details>/)![0];
  expect(upcoming).toContain('open=""');
  expect(upcoming.indexOf("Next event")).toBeLessThan(upcoming.indexOf("Later event"));
  expect(upcoming).not.toContain("Past event");
  expect(past).not.toContain('open=""');
  expect(past).toContain("Past event");
  expect(past).toContain('href="/company/studio/events/old/tickets"');
});
it.each([
  ["PUBLISHED", "bg-green-100"], ["CANCELLED", "bg-red-100"], ["COMPLETED", "bg-zinc-200"],
])("keeps %s staff events visible with status and role in separate cells", async (status, color) => {
  db.event.findMany.mockResolvedValue([{ ...event, status, staff: [{ id: "s" }], bookings: confirmedBookings }]);
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain(color);
  const cells = html.match(/<td[\s\S]*?<\/td>/g)!;
  expect(cells[4]).toContain("Veranstaltungsteam"); expect(cells[4]).not.toContain("Ticketverwaltung");
  // Ticket management is only offered for published events with confirmed bookings.
  if (status === "PUBLISHED") expect(cells[5]).toContain('href="/company/studio/events/event-1/tickets"');
  else {
    expect(html).not.toContain("Ticketverwaltung");
    expect(html).not.toContain('href="/events/studio/event-1"');
  }
});
it("hides ticket management for published events without confirmed bookings", async () => {
  db.event.findMany.mockResolvedValue([{ ...event, staff: [{ id: "s" }] }]);
  const html = renderToStaticMarkup(await Page());
  expect(html).toContain('href="/events/studio/event-1"');
  expect(html).not.toContain("Ticketverwaltung");
});
