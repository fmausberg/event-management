import { beforeEach, expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { currentVenueConfirmation, ensureVenueApproval, initializeVenueApprovals, queueVenueConfirmations } from "@/lib/venues/confirmation";

const { tx } = vi.hoisted(() => ({ tx: {
  event: { findMany: vi.fn(), findUniqueOrThrow: vi.fn() },
  eventVenueApproval: { findMany: vi.fn(), createMany: vi.fn(), create: vi.fn(), update: vi.fn() },
  mailOutbox: { upsert: vi.fn() },
} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => tx }));
vi.mock("@/lib/auth/verification", () => ({ accountOrigin: () => "https://events.example" }));
vi.mock("@/lib/taxes/service", () => ({ resolveEventTax: vi.fn() }));
vi.mock("@/lib/companies/notifications", () => ({ companyRecipients: vi.fn() }));
vi.mock("@/lib/payments/mail", () => ({ encryptPaymentMail: (message: unknown) => message }));

const client = tx as unknown as Prisma.TransactionClient;
const approval = () => ({
  id: "approval", eventId: "event", venueId: "venue", batchId: null,
  status: "PENDING", manual: false, respondedAt: null,
  event: {
    venueId: "venue", companyId: "company", status: "PENDING_VENUE_CONFIRMATION",
    name: "Workshop", beginsAt: new Date("2030-01-01T10:00:00Z"), endsAt: new Date("2030-01-01T12:00:00Z"),
    company: { name: "Company", slug: "company" }, trainers: [],
    venue: { name: "Location", staff: [
      { email: "NEW@example.com", user: null },
      { email: "unverified@example.com", user: null },
      { email: null, user: { email: "verified@example.com" } },
    ] },
  },
});

beforeEach(() => vi.resetAllMocks());

it("keeps approval pending when contacts have no accounts", async () => {
  tx.event.findMany.mockResolvedValue([{ id: "event", venueId: "venue", venue: { _count: { staff: 2 } } }]);
  await initializeVenueApprovals(client, ["event"]);
  expect(tx.event.findMany.mock.calls[0][0].select.venue.select._count.select.staff.where).toHaveProperty("OR");
  expect(tx.eventVenueApproval.createMany).toHaveBeenCalledWith({
    data: [expect.objectContaining({ status: "PENDING", respondedAt: null, respondedById: null })], skipDuplicates: true,
  });
});

it("still automatically approves a venue without contacts", async () => {
  tx.event.findMany.mockResolvedValue([{ id: "event", venueId: "venue", venue: { _count: { staff: 0 } } }]);
  await initializeVenueApprovals(client, ["event"]);
  expect(tx.eventVenueApproval.createMany.mock.calls[0][0].data[0]).toMatchObject({ status: "ACCEPTED", respondedAt: expect.any(Date) });
});

it("preserves existing accepted approvals when a contact later registers", async () => {
  const existing = { id: "approval", venueId: "venue", status: "ACCEPTED" };
  tx.event.findUniqueOrThrow.mockResolvedValue({ venueId: "venue", status: "PUBLISHED", venueApproval: existing, venue: { _count: { staff: 1 } } });
  expect(await ensureVenueApproval(client, "event")).toEqual(existing);
  expect(tx.eventVenueApproval.update).not.toHaveBeenCalled();
  expect(tx.eventVenueApproval.create).not.toHaveBeenCalled();
});

it("queues requests for every address, including contacts without accounts, without duplicates", async () => {
  const row = approval();
  row.event.venue.staff.push({ email: "new@example.com", user: null });
  tx.eventVenueApproval.findMany.mockResolvedValueOnce([{ id: "approval", batchId: null }]).mockResolvedValueOnce([row]);
  await queueVenueConfirmations(client, ["event"]);
  expect(tx.mailOutbox.upsert).toHaveBeenCalledTimes(3);
  expect(tx.mailOutbox.upsert.mock.calls.map(([args]) => args.create.encryptedMessage.to)).toEqual([
    "new@example.com", "unverified@example.com", "verified@example.com",
  ]);
  const message = tx.mailOutbox.upsert.mock.calls[0][0].create.encryptedMessage;
  expect(message.text).toContain("registriert euch mit genau dieser Adresse");
  expect(message.html).toContain("registriert euch mit genau dieser Adresse");
  expect(message.text).toContain("/login?returnTo=%2Faccount%2Feventmanagement");
});

it("allows delivery before registration but drops a removed recipient", async () => {
  tx.eventVenueApproval.findMany.mockResolvedValue([approval()]);
  expect(await currentVenueConfirmation(client, ["approval"], "company", "new@example.com", new Date())).not.toBeNull();
  expect(await currentVenueConfirmation(client, ["approval"], "company", "removed@example.com", new Date())).toBeNull();
});

it("waits for trainers before queuing requests to unregistered contacts", async () => {
  const row = approval();
  const pending = { ...row, event: { ...row.event, trainers: [{ responseStatus: "PENDING" }] } };
  tx.eventVenueApproval.findMany.mockResolvedValueOnce([{ id: "approval", batchId: null }]).mockResolvedValueOnce([pending]);
  await queueVenueConfirmations(client, ["event"]);
  expect(tx.mailOutbox.upsert).not.toHaveBeenCalled();
});
