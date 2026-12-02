"use server";
import { withSessionAudit } from "@/lib/audit/session";

import { Prisma } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { MemberAccessError, requireCompanyAccess } from "@/lib/companies/members";
import { getPrisma } from "@/lib/db/prisma";
import { venueSchema, type VenueState } from "@/lib/venues/validation";
import { emailSchema } from "@/lib/auth/validation";
import { auth } from "@/auth";
import { notifyAssignment } from "@/lib/mail/assignment";

function refresh(slug: string) {
  revalidatePath(`/company/${encodeURIComponent(slug)}/venues`);
  revalidatePath(`/company/${encodeURIComponent(slug)}/event-series`);
  revalidatePath("/admin/companies");
}
function failure(error: unknown): VenueState {
  if (error instanceof MemberAccessError) return { message: error.message };
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") return { message: "Verknüpfte Datensätze haben sich geändert. Bitte lade die Seite neu." };
  return { message: "Die Änderung konnte nicht gespeichert werden. Bitte versuche es erneut." };
}
function validId(id: unknown): id is string { return typeof id === "string" && !!id.trim() && id.length <= 191; }

export async function saveVenue(slug: string, id: string | null, _previous: VenueState, form: FormData): Promise<VenueState> {
  return withSessionAudit("company/[companyKey]/venues.saveVenue", async () => {
  let assignmentId: string | undefined;
  try {
    const { company } = await requireCompanyAccess(slug);
    if (id !== null && !validId(id)) return { message: "Ungültiger Ort." };
    const parsed = venueSchema.safeParse(Object.fromEntries(Object.keys(venueSchema.shape).map((key) => [key, form.get(key)])));
    if (!parsed.success) return { message: "Bitte korrigiere die markierten Felder.", errors: parsed.error.flatten().fieldErrors };
    const staffEmail = id === null ? emailSchema.safeParse(form.get("staffEmail")) : null;
    if (staffEmail && !staffEmail.success) return { message: "Bitte trage mindestens eine ortsverantwortliche Person mit gültiger E-Mail-Adresse ein.", errors: { staffEmail: ["Bitte gib eine gültige E-Mail-Adresse für das Ortsteam ein."] } };
    const actor = id === null ? (await auth())?.user?.id : null;
    if (id === null && !actor) throw new MemberAccessError("UNAUTHENTICATED");
    const db = getPrisma();
    const result = await db.$transaction(async tx => {
      const countryCode = parsed.data.countryCode;
      if (!countryCode || !await tx.companyTaxRule.findUnique({ where: { companyId_countryCode: { companyId: company.id, countryCode } }, select: { id: true } })) {
        return { message: "Bitte ein steuerlich gepflegtes Land dieser Company auswählen. Weitere Länder kann dein Company Admin oder Admin in den Steuereinstellungen ergänzen.", errors: { countryCode: ["Für dieses Land fehlt eine Steuerregel dieser Company."] } };
      }
      if (id === null && staffEmail?.success && actor) {
        const users = await tx.user.findMany({ where: { email: { equals: staffEmail.data, mode: "insensitive" } }, select: { id: true, emailVerified: true } });
        if (users.length > 1) return { message: "Die E-Mail-Adresse ist keinem eindeutigen Account zugeordnet.", errors: { staffEmail: ["Bitte verwende eine eindeutig zugeordnete E-Mail-Adresse."] } };
        const venue = await tx.venue.create({ data: { ...parsed.data, companyId: company.id } });
        const assignment = await tx.venueStaff.create({ data: { venueId: venue.id, email: staffEmail.data, userId: users[0]?.emailVerified ? users[0].id : null, assignedById: actor } });
        assignmentId = assignment.id;
      }
      else if (id !== null) {
        const updated = await tx.venue.updateMany({ where: { id, companyId: company.id }, data: parsed.data });
        if (!updated.count) return { message: "Dieser Ort existiert nicht in dieser Company." };
      }
      return { success: true };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (!result.success) return result;
  } catch (error) { return failure(error); }
  refresh(slug);
  if (assignmentId) {
    const notification = await notifyAssignment("venue", slug, assignmentId);
    return { success: true, message: `Ort wurde mit Ortsteam erstellt. ${notification.message}` };
  }
  return { success: true, message: id === null ? "Ort wurde erstellt." : "Ort wurde gespeichert." };

  });
}

export async function deleteVenue(slug: string, id: string, _previous: VenueState, form: FormData): Promise<VenueState> {
  return withSessionAudit("company/[companyKey]/venues.deleteVenue", async () => {
  try {
    const { company } = await requireCompanyAccess(slug);
    if (!validId(id) || form.get("confirmed") !== "yes") return { message: "Bitte bestätige das Löschen eines gültigen Ortes." };
    const result = await getPrisma().venue.deleteMany({ where: { id, companyId: company.id, events: { none: {} }, suggestedForSeries: { none: {} } } });
    if (!result.count) return { message: "Der Ort hat noch Veranstaltungen oder Veranstaltungsreihen oder existiert nicht in dieser Company." };
  } catch (error) { return failure(error); }
  refresh(slug);
  return { success: true, message: "Ort wurde gelöscht." };

  });
}
