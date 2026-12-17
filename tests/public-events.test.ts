import { PublicHeader } from "@/components/public-events";
import { auth } from "@/auth";
import { beforeEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { getPublicEvents } from "@/lib/events/public-events";
import Page from "@/app/(public)/events/page";
import CompanyPage from "@/app/(public)/events/[companySlug]/page";
import { NavigationShell } from "@/components/navigation-shell";
const { findMany, groupBy, pathname, company } = vi.hoisted(() => ({ findMany: vi.fn(), groupBy: vi.fn(), pathname: vi.fn(), company: vi.fn() }));
vi.mock("@/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => ({ event: { findMany }, booking: { groupBy }, company: { findUnique: company } }) }));
vi.mock("next/navigation", () => ({ usePathname: pathname, useRouter: () => ({ push: vi.fn() }), notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("@/app/(auth)/actions", () => ({ logout: vi.fn() }));
beforeEach(() => { vi.resetAllMocks(); pathname.mockReturnValue("/events"); findMany.mockResolvedValue([]); groupBy.mockResolvedValue([]); });
// Events only become public once every trainer and the venue team (if approval is required) have accepted.
const confirmedOnly = { trainers: { none: { responseStatus: { not: "ACCEPTED" } } }, AND: [{ OR: [{ venueApproval: { is: null } }, { venueApproval: { is: { status: "ACCEPTED" } } }] }] };
it("queries only published, confirmed events that have not ended and selects no private data", async () => {
 await getPublicEvents();
 expect(findMany).toHaveBeenCalledWith({ where: { status: "PUBLISHED", ...confirmedOnly, endsAt: { gt: expect.any(Date) } }, orderBy: [{ beginsAt: "asc" }, { id: "asc" }], select: {
  id: true, name: true, shortdescription: true, imageUrl: true, beginsAt: true, ticketPrice: true, currency: true, maxSeats: true, company: { select: { name: true, slug: true } }, venue: { select: { name: true, city: true } }, eventSeries: { select: { imageUrl: true } },
 } });
});
it("scopes company listings in the database and renders the shared search and filters", async () => {
 company.mockResolvedValue({ name: "Veranstaltung Yoga" });
 const html = renderToStaticMarkup(await CompanyPage({ params: Promise.resolve({ companySlug: "event-yoga" }) }));
 expect(company).toHaveBeenCalledWith({ where: { slug: "event-yoga" }, select: { name: true } });
 expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { status: "PUBLISHED", ...confirmedOnly, endsAt: { gt: expect.any(Date) }, company: { slug: "event-yoga" } } }));
 for (const label of ["Veranstaltungen – Veranstaltung Yoga", "Name oder Ort", "Alle Städte", "Sortierung", "Noch keine veröffentlichten Veranstaltungen"]) expect(html).toContain(label);
});
it("returns not found for unknown company slugs without querying all events", async () => {
 company.mockResolvedValue(null);
 await expect(CompanyPage({ params: Promise.resolve({ companySlug: "missing" }) })).rejects.toThrow("NOT_FOUND");
 expect(findMany).not.toHaveBeenCalled();
});
it("keeps the company scope when retrying a failed listing", async () => {
 company.mockResolvedValue({ name: "Veranstaltung Yoga" }); findMany.mockRejectedValue(new Error("offline"));
 const html = renderToStaticMarkup(await CompanyPage({ params: Promise.resolve({ companySlug: "event-yoga" }) }));
 expect(html).toContain("konnten gerade nicht geladen werden"); expect(html).toContain('href="/events/event-yoga"');
});
it("renders the embedded listing without menus and opens event links outside the iframe", async () => {
 company.mockResolvedValue({ name: "Veranstaltung Yoga" });
 findMany.mockResolvedValue([{ id: "event-1", maxSeats: 10, name: "Yoga", shortdescription: null, beginsAt: new Date("2026-10-16T08:00:00Z"), ticketPrice: { toFixed: () => "19.50" }, currency: "EUR", company: { name: "Veranstaltung Yoga", slug: "event-yoga" }, venue: null, eventSeries: null }]);
 const html = renderToStaticMarkup(await CompanyPage({ params: Promise.resolve({ companySlug: "event-yoga" }), searchParams: Promise.resolve({ embed: "1" }) }));
 expect(html).not.toContain("Öffentliches Menü"); expect(html).not.toContain("min-h-dvh");
 expect(html).not.toContain("<footer");
 expect(html).toContain("Alle Städte"); expect(html).not.toContain("Entdecke dein nächstes Erlebnis.");
 expect(html.match(/target="_blank"/g)).toHaveLength(2);
 expect(html.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
});
it("preserves embed mode on the retry link", async () => {
 company.mockRejectedValue(new Error("offline"));
 const html = renderToStaticMarkup(await CompanyPage({ params: Promise.resolve({ companySlug: "event-yoga" }), searchParams: Promise.resolve({ embed: "1" }) }));
 expect(html).not.toContain("Öffentliches Menü"); expect(html).toContain('href="/events/event-yoga?embed=1"');
});
it("renders cards, prices, dates, links and the requested menu", async () => {
 findMany.mockResolvedValue([{ id: "event-1", maxSeats: 10, name: "Yoga", shortdescription: "Entspannung", beginsAt: new Date("2026-10-16T08:00:00Z"), ticketPrice: { toFixed: () => "19.50" }, currency: "EUR", company: { name: "Studio", slug: "studio" }, venue: { name: "Saal", city: "Berlin" }, eventSeries: { imageUrl: null } }]);
 const html = renderToStaticMarkup(await Page());
 for (const path of ["impressum", "datenschutz", "agbs"]) expect(html).toContain(`href="https://event-yoga.com/${path}/"`);
 expect(html).toContain("Yoga"); expect(html).toContain("19,50"); expect(html).toContain("Fr., 16.10.2026, 10:00");
 expect(html).toContain('href="/events/studio/event-1"');
 for (const label of ["Login", "Registrieren", "Information"]) expect(html).toContain(label);
});
it("uses the copied event cover and never restores a removed image from its series", async () => {
 const event = { id: "event-1", maxSeats: 10, name: "Yoga", shortdescription: null, beginsAt: new Date("2026-10-16T08:00:00Z"), ticketPrice: { toFixed: () => "19.50" }, currency: "EUR", company: { name: "Studio", slug: "studio" }, venue: null, eventSeries: { imageUrl: "https://images.example/series.jpg" } };
 findMany.mockResolvedValue([{ ...event, imageUrl: "https://res.cloudinary.com/test/image/upload/cover.jpg" }]);
 const html = renderToStaticMarkup(await Page()); expect(html).toContain('src="https://res.cloudinary.com/test/image/upload/c_fill,g_center,w_640,h_360/q_auto:eco/f_auto/cover.jpg"'); expect(html).not.toContain('src="https://images.example/series.jpg"');
 findMany.mockResolvedValue([{ ...event, imageUrl: null }]);
 expect(renderToStaticMarkup(await Page())).not.toContain('src="https://images.example/series.jpg"');
});
it("shows distinct empty and error states", async () => {
 expect(renderToStaticMarkup(await Page())).toContain("Noch keine veröffentlichten Veranstaltungen");
 findMany.mockRejectedValue(new Error("offline"));
 expect(renderToStaticMarkup(await Page())).toContain("konnten gerade nicht geladen werden");
});
it.each([10, 12])("disables the card button when %i seats are booked out of 10", async (quantity) => {
 findMany.mockResolvedValue([{ id: "event-1", maxSeats: 10, name: "Yoga", shortdescription: null, beginsAt: new Date("2026-10-16T08:00:00Z"), ticketPrice: { toFixed: () => "19.50" }, currency: "EUR", company: { name: "Studio", slug: "studio" }, venue: null, eventSeries: null }]);
 groupBy.mockResolvedValue([{ eventId: "event-1", _sum: { quantity } }]);
 const html = renderToStaticMarkup(await Page());
 expect(html).toMatch(/<button[^>]*disabled=""[^>]*>ausgebucht<\/button>/);
 expect(html).not.toContain('aria-label="Details zu Yoga"');
 expect(groupBy).toHaveBeenCalledWith({ by: ["eventId"], where: { eventId: { in: ["event-1"] }, status: { in: ["CONFIRMED", "PENDING_PAYMENT"] } }, _sum: { quantity: true } });
 groupBy.mockResolvedValue([{ eventId: "event-1", _sum: { quantity: 9 } }]);
 const available = renderToStaticMarkup(await Page());
 expect(available).not.toContain("ausgebucht");
 expect(available).toContain('aria-label="Details zu Yoga"');
});
it("shows the sidebar and top navigation for signed-in event visitors", () => {
 const html = renderToStaticMarkup(createElement(NavigationShell, { data: { user: { name: "Ada", email: "ada@example.com" }, groups: [] } }, "Public content"));
 expect(html).toContain('aria-label="Seitenleiste"');
 expect(html).toContain('aria-label="Breadcrumb"');
 expect(html).toContain("Public content");
});

it("omits the guest header for signed-in visitors, including load failures", async () => {
 vi.mocked(auth).mockResolvedValue({ user: { id: "user-1" } } as never);
 expect(renderToStaticMarkup(await Page())).not.toContain('href="/login"');
 expect(renderToStaticMarkup(await Page())).not.toContain('<summary');
 findMany.mockRejectedValue(new Error("offline"));
 const html = renderToStaticMarkup(await Page());
 expect(html).toContain("konnten gerade nicht geladen werden");
 expect(html).not.toContain('<summary');
});

it("shows profile and management links only when signed in", () => {
 const html = renderToStaticMarkup(createElement(PublicHeader, { signedIn: true }));
 expect(html).toMatch(/href="\/account"[^>]*>Zur Plattform<\/a>/); expect(html).toContain("Mein Profil"); expect(html).toContain('href="/account"');
 expect(html).toContain("Information"); expect(html).toContain('href="/"');
 expect(html).not.toContain("Einloggen"); expect(html).not.toContain("Registrieren");
});
