import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import AccountPage from "@/app/account/page";

const { auth, venues, events, redirect } = vi.hoisted(() => ({
  venues: vi.fn(), events: vi.fn(),
  auth: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock("@/auth", () => ({ auth }));
vi.mock("@/app/(auth)/actions", () => ({ logout: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => ({ venueStaff: { findMany: venues }, eventStaff: { findMany: events } }) }));
vi.mock("next/navigation", () => ({ redirect }));

beforeEach(() => {
  vi.resetAllMocks();
  venues.mockResolvedValue([]); events.mockResolvedValue([]);
  auth.mockResolvedValue({ user: { id: "user-1", name: "Ada", email: "ada@example.com" } });
});

it("shows the signed-in account and hides empty staff sections", async () => {
  const html = renderToStaticMarkup(await AccountPage());

  expect(html).toContain("Angemeldet als Ada");
  expect(html).toContain("ada@example.com");
  expect(html).toContain("Abmelden");
  expect(html).not.toContain("Meine Ortsteam-Einteilungen");
  expect(html).not.toContain("Meine Veranstaltungsteam-Einteilungen");
});

it("shows only personal staff assignments below the account details with company and event link", async () => {
 venues.mockResolvedValue([{ id: "v1", venue: { name: "Studio", company: { name: "Ort Company" } }, assignedBy: { email: "venue-admin@example.com" } }]);
 events.mockResolvedValue([{ id: "e1", event: { id: "event-1", name: "Veranstaltung Yoga", beginsAt: new Date("2026-10-16T08:00:00Z"), company: { name: "Veranstaltung Company", slug: "yoga" } }, assignedBy: { email: "event-admin@example.com" } }]);
 const html = renderToStaticMarkup(await AccountPage());
 for (const query of [venues, events]) expect(query).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: "user-1" } }));
 for (const value of ["Studio", "Ort Company", "Veranstaltung Company", "venue-admin@example.com", "event-admin@example.com", "16.10.2026, 10:00"]) expect(html).toContain(value);
 expect(html).toContain('href="/events/yoga/event-1"');
 expect(html.indexOf("Abmelden")).toBeGreaterThan(-1);
 expect(html.indexOf("Abmelden")).toBeLessThan(html.indexOf("Meine Ortsteam-Einteilungen"));
 expect(html.indexOf("Meine Ortsteam-Einteilungen")).toBeLessThan(html.indexOf("Meine Veranstaltungsteam-Einteilungen"));
});

it("rejects sessions without an account ID before querying assignments", async () => {
 auth.mockResolvedValue({ user: { email: "ada@example.com" } });
 redirect.mockImplementation(() => { throw new Error("LOGIN"); });
 await expect(AccountPage()).rejects.toThrow("LOGIN");
 expect(venues).not.toHaveBeenCalled(); expect(events).not.toHaveBeenCalled();
});
