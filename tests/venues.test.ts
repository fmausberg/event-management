import { beforeEach, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { saveVenue, deleteVenue } from "@/app/company/[companyKey]/venues/actions";
import Page from "@/app/company/[companyKey]/venues/page";
import { getCompanyVenues } from "@/lib/venues/data";
import { venueSchema } from "@/lib/venues/validation";
const { auth, notifyAssignment, db } = vi.hoisted(() => ({ auth: vi.fn(), notifyAssignment: vi.fn(), db: {
 $transaction: vi.fn(), companyTaxRule: { findUnique: vi.fn(), findMany: vi.fn() },
 eventReview: { groupBy: vi.fn() },
 user: { findUnique: vi.fn(), findMany: vi.fn() }, company: { findUnique: vi.fn() }, companyMembership: { findUnique: vi.fn() },
 venueStaff: { create: vi.fn() },
 venue: { findMany: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
} }));
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/mail/assignment", () => ({ notifyAssignment }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("LOGIN"); }, notFound: () => { throw new Error("NOT_FOUND"); } }));
const values = { name: " Studio ", addressLine1: " Street 1 ", addressLine2: "", postalCode: "01234", city: "Berlin", countryCode: "de", staffEmail: " Team@example.com " };
function form(overrides: Record<string,string> = {}) { const data = new FormData(); Object.entries({ ...values, ...overrides }).forEach(([key,value]) => data.set(key,value)); return data; }
beforeEach(() => {
 vi.resetAllMocks(); db.$transaction.mockImplementation(async work => work(db)); db.companyTaxRule.findUnique.mockResolvedValue({ id: "tax-rule" }); db.companyTaxRule.findMany.mockResolvedValue([{ countryCode: "DE" }, { countryCode: "AT" }]); auth.mockResolvedValue({ user: { id: "actor" } }); db.user.findUnique.mockResolvedValue({ role: "ADMIN" });
 db.eventReview.groupBy.mockResolvedValue([]);
 notifyAssignment.mockResolvedValue({ success: true, message: "Benachrichtigung wurde gesendet." });
 db.user.findMany.mockResolvedValue([]);
 db.venue.create.mockResolvedValue({ id: "venue-id" });
 db.venueStaff.create.mockResolvedValue({ id: "staff-id" });
 db.company.findUnique.mockResolvedValue({ id: "company-id", slug: "yoga", name: "Yoga" });
 db.venue.findMany.mockResolvedValue([]);
 db.venue.updateMany.mockResolvedValue({ count: 1 }); db.venue.deleteMany.mockResolvedValue({ count: 1 });
});
it("creates with trusted company and normalized address", async () => {
 expect((await saveVenue("yoga", null, {}, form({ companyId: "foreign", createdById: "foreign" }))).success).toBe(true);
 expect(db.venue.create).toHaveBeenCalledWith({ data: expect.objectContaining({ name: "Studio", companyId: "company-id", addressLine1: "Street 1", countryCode: "DE", postalCode: "01234", addressLine2: null }) });
 expect(db.venueStaff.create).toHaveBeenCalledWith({ data: { venueId: "venue-id", email: "team@example.com", userId: null, assignedById: "actor" } });
 expect(notifyAssignment).toHaveBeenCalledWith("venue", "yoga", "staff-id");
});
it.each(["", "invalid"])("rejects creation without a valid initial team contact: %j", async (staffEmail) => {
 const result = await saveVenue("yoga", null, {}, form({ staffEmail }));
 expect(result.errors?.staffEmail).toBeDefined();
 expect(db.venue.create).not.toHaveBeenCalled();
});
it("links the initial team contact to a verified account", async () => {
 db.user.findMany.mockResolvedValue([{ id: "contact-id", emailVerified: new Date() }]);
 expect((await saveVenue("yoga", null, {}, form())).success).toBe(true);
 expect(db.venueStaff.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: "contact-id" }) });
});
it("scopes updates and deletes to company and preserves events", async () => {
 await saveVenue("yoga", "series-1", {}, form());
 expect(db.venue.updateMany).toHaveBeenCalledWith({ where: { id: "series-1", companyId: "company-id" }, data: expect.any(Object) });
 await deleteVenue("yoga", "series-1", {}, form({ confirmed: "yes" }));
 expect(db.venue.deleteMany).toHaveBeenCalledWith({ where: { id: "series-1", companyId: "company-id", events: { none: {} }, suggestedForSeries: { none: {} } } });
});
it.each(["COMPANY_USER", "COMPANY_ADMIN"])("allows active %s", async (role) => {
 db.user.findUnique.mockResolvedValue({ role: "USER" }); db.companyMembership.findUnique.mockResolvedValue({ role, status: "ACTIVE" });
 expect((await saveVenue("yoga", null, {}, form())).success).toBe(true);
});
it.each([null, { role: "COMPANY_ADMIN", status: "SUSPENDED" }, { role: "COMPANY_ADMIN", status: "INVITED" }])("denies insufficient membership %j", async (membership) => {
 db.user.findUnique.mockResolvedValue({ role: "USER" }); db.companyMembership.findUnique.mockResolvedValue(membership);
 await expect(getCompanyVenues("yoga")).rejects.toThrow();
 expect((await saveVenue("yoga", null, {}, form())).success).toBeUndefined();
 expect((await deleteVenue("yoga", "series-1", {}, form({ confirmed: "yes" }))).success).toBeUndefined();
 expect(db.venue.create).not.toHaveBeenCalled(); expect(db.venue.deleteMany).not.toHaveBeenCalled();
});
it("rejects missing confirmation, missing series and linked events", async () => {
 expect((await deleteVenue("yoga", "series-1", {}, form())).success).toBeUndefined();
 expect(db.venue.deleteMany).not.toHaveBeenCalled();
 db.venue.deleteMany.mockResolvedValue({ count: 0 }); db.venue.updateMany.mockResolvedValue({ count: 0 });
 expect((await deleteVenue("yoga", "series-1", {}, form({ confirmed: "yes" }))).success).toBeUndefined();
 expect((await saveVenue("yoga", "series-1", {}, form())).success).toBeUndefined();
});
it.each([{ name: " " }, { countryCode: "DEU" }, { countryCode: "12" }, { city: "x".repeat(161) }])("validates inputs %j", (invalid) => { expect(venueSchema.safeParse({ ...values, ...invalid }).success).toBe(false); });
it("renders empty table and create option, and redirects guests", async () => {
 const props = { params: Promise.resolve({ companyKey: "yoga" }) };
 const html = renderToStaticMarkup(await Page(props));
 expect(html).toContain("Noch keine Orte vorhanden"); expect(html).toContain("+ Ort erstellen");
 auth.mockResolvedValue(null); await expect(Page(props)).rejects.toThrow("LOGIN");
 expect((await saveVenue("yoga", null, {}, form())).success).toBeUndefined();
});
it("scopes listing and returns relation counts", async () => {
 await getCompanyVenues("yoga");
 expect(db.venue.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { companyId: "company-id" }, select: expect.objectContaining({ _count: { select: { events: true, suggestedForSeries: true } } }) }));
});
it("handles a concurrent foreign-key reference safely", async () => {
 db.venue.deleteMany.mockRejectedValue(new Error("foreign key"));
 expect((await deleteVenue("yoga", "venue-1", {}, form({ confirmed: "yes" }))).success).toBeUndefined();
});

it("rejects a country without a current company tax rule", async () => {
 db.companyTaxRule.findUnique.mockResolvedValue(null);
 const result = await saveVenue("yoga", null, {}, form({ countryCode: "FR" }));
 expect(result.success).not.toBe(true); expect(result.errors?.countryCode).toBeDefined();
 expect(db.companyTaxRule.findUnique).toHaveBeenCalledWith({ where: { companyId_countryCode: { companyId: "company-id", countryCode: "FR" } }, select: { id: true } });
 expect(db.venue.create).not.toHaveBeenCalled();
});
it("requires a configured country even for an otherwise valid empty country input", async () => {
 expect((await saveVenue("yoga", null, {}, form({ countryCode: "" }))).success).not.toBe(true);
 expect(db.venue.create).not.toHaveBeenCalled();
});
it("checks configured countries on edits too", async () => {
 db.companyTaxRule.findUnique.mockResolvedValue(null);
 expect((await saveVenue("yoga", "venue-id", {}, form({ countryCode: "FR" }))).success).not.toBe(true);
 expect(db.venue.updateMany).not.toHaveBeenCalled();
});
it("returns configured country codes without exposing tax rates", async () => {
 expect((await getCompanyVenues("yoga")).allowedCountryCodes).toEqual(["DE", "AT"]);
 expect(db.companyTaxRule.findMany).toHaveBeenCalledWith({ where: { companyId: "company-id" }, select: { countryCode: true }, orderBy: { countryCode: "asc" } });
});
