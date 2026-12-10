import { beforeEach, expect, it, vi } from "vitest";
import { addVenueStaff, listVenueStaff, removeVenueStaff } from "@/app/company/[companyKey]/venues/staff-actions";
const { access, queueVenueConfirmations, synchronizeTrainerConfirmation, deliverPendingVenueConfirmations, db } = vi.hoisted(() => ({ access: vi.fn(), queueVenueConfirmations: vi.fn(), synchronizeTrainerConfirmation: vi.fn(), deliverPendingVenueConfirmations: vi.fn(), db: { $transaction: vi.fn(), event: { findMany: vi.fn() }, venue: { findFirst: vi.fn() }, venueStaff: { create: vi.fn(), findMany: vi.fn(), deleteMany: vi.fn(), count: vi.fn() }, user: { findMany: vi.fn() } } }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/venues/confirmation", () => ({ queueVenueConfirmations }));
vi.mock("@/lib/trainers/confirmation", () => ({ synchronizeTrainerConfirmation }));
vi.mock("@/lib/tickets/outbox", () => ({ deliverPendingVenueConfirmations }));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: "actor" } }) }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/mail/assignment", () => ({ notifyAssignment: async () => ({ success: true, message: "Benachrichtigung wurde gesendet." }) }));
vi.mock("@/lib/companies/members", async (original) => ({ ...await original<typeof import("@/lib/companies/members")>(), requireCompanyAccess: access }));
beforeEach(() => { vi.resetAllMocks(); db.$transaction.mockImplementation(async work => work(db)); db.event.findMany.mockResolvedValue([]); db.venueStaff.count.mockResolvedValue(2); db.venueStaff.create.mockResolvedValue({ id: "assignment" }); access.mockResolvedValue({ company: { id: "company" } }); db.venue.findFirst.mockResolvedValue({ id: "venue" }); db.user.findMany.mockResolvedValue([]); });
it("normalizes email and supports staff without an account", async () => {
 expect(await addVenueStaff("slug", "venue", " ADA@example.com ")).toMatchObject({ success: true });
 expect(db.venueStaff.create).toHaveBeenCalledWith({ data: { venueId: "venue", email: "ada@example.com", userId: null, assignedById: "actor" } });
});
it("links existing users", async () => {
 db.user.findMany.mockResolvedValue([{ id: "user", emailVerified: new Date() }]);
 await addVenueStaff("slug", "venue", "ada@example.com");
 expect(db.venueStaff.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: "user" }) });
});
it("rejects foreign venues for all operations", async () => {
 db.venue.findFirst.mockResolvedValue(null);
 await addVenueStaff("slug", "foreign", "ada@example.com"); await listVenueStaff("slug", "foreign"); await removeVenueStaff("slug", "foreign", "staff");
 expect(db.venueStaff.create).not.toHaveBeenCalled(); expect(db.venueStaff.findMany).not.toHaveBeenCalled(); expect(db.venueStaff.deleteMany).not.toHaveBeenCalled();
 expect(db.venue.findFirst).toHaveBeenCalledWith({ where: { id: "foreign", companyId: "company" }, select: { id: true } });
});
it("queues venue confirmations for events waiting on the venue after adding staff", async () => {
 db.event.findMany.mockResolvedValue([{ id: "event-1" }, { id: "event-2" }]);
 expect(await addVenueStaff("slug", "venue", "ada@example.com")).toMatchObject({ success: true, message: "Benachrichtigung wurde gesendet." });
 expect(db.event.findMany).toHaveBeenCalledWith({ where: { venueId: "venue", status: "PENDING_VENUE_CONFIRMATION" }, select: { id: true } });
 expect(queueVenueConfirmations).toHaveBeenCalledWith(db, ["event-1", "event-2"]);
 expect(deliverPendingVenueConfirmations).toHaveBeenCalled();
});
it("keeps at least one person in the venue team", async () => {
 db.venueStaff.count.mockResolvedValue(1);
 expect(await removeVenueStaff("slug", "venue", "staff")).toMatchObject({ message: expect.stringContaining("Mindestens eine") });
 expect(db.venueStaff.deleteMany).not.toHaveBeenCalled();
});
it("resynchronizes pending confirmations after removing staff", async () => {
 db.event.findMany.mockResolvedValue([{ id: "event-1" }]);
 expect(await removeVenueStaff("slug", "venue", "staff")).toEqual({ success: true });
 expect(synchronizeTrainerConfirmation).toHaveBeenCalledWith(db, "event-1");
 expect(deliverPendingVenueConfirmations).toHaveBeenCalled();
});
it("checks access and scopes removal", async () => {
 await removeVenueStaff("slug", "venue", "staff");
 expect(db.venueStaff.deleteMany).toHaveBeenCalledWith({ where: { id: "staff", venueId: "venue" } });
 access.mockRejectedValue(new Error("denied"));
 expect((await addVenueStaff("slug", "venue", "ada@example.com")).success).toBeUndefined();
 expect(db.venueStaff.create).not.toHaveBeenCalled();
});
it("shows sorted statuses including accounts created after assignment", async () => {
 db.venueStaff.findMany.mockResolvedValue([{ id: "z", email: "z@example.com", user: null }, { id: "b", email: "b@example.com", user: null }, { id: "a", email: "a@example.com", user: { email: "a@example.com", emailVerified: new Date() } }]);
 db.user.findMany.mockResolvedValue([{ email: "b@example.com", emailVerified: null }]);
 expect((await listVenueStaff("slug", "venue")).staff).toEqual([{ id: "a", email: "a@example.com", status: "verified" }, { id: "b", email: "b@example.com", status: "not verified" }, { id: "z", email: "z@example.com", status: "no account" }]);
});
it("validates email before writing", async () => {
 await addVenueStaff("slug", "venue", "bad");
 expect(db.venueStaff.create).not.toHaveBeenCalled();
});

it("keeps existing unverified accounts unlinked", async () => {
 db.user.findMany.mockResolvedValue([{ id: "user", emailVerified: null }]);
 await addVenueStaff("slug", "scope", "ada@example.com");
 expect(db.venueStaff.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: null }) });
});
