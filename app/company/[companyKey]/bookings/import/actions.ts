"use server";
import { revalidatePath } from "next/cache";
import { withSessionAudit } from "@/lib/audit/session";
import { analyzeBookingImport, bookingImportErrorMessage, commitBookingImport, type ImportPreview, type ImportResult } from "@/lib/booking-imports/service";

export type PreviewState = { preview?: ImportPreview; error?: string };
export type ImportState = { result?: ImportResult; error?: string };

export async function previewBookingImport(slug: string, form: FormData): Promise<PreviewState> {
  try { return { preview: await analyzeBookingImport(slug, form.get("file")) }; }
  catch (error) {
    if (!(error instanceof Error) || error.constructor === Error) console.error("Booking import preview failed", error);
    return { error: bookingImportErrorMessage(error) };
  }
}

export async function runBookingImport(slug: string, form: FormData): Promise<ImportState> {
  return withSessionAudit("company/[companyKey]/bookings/import.runBookingImport", async () => {
    let result: ImportResult;
    try {
      let decisions: unknown;
      try { decisions = JSON.parse(String(form.get("decisions") ?? "")); } catch { decisions = null; }
      result = await commitBookingImport(slug, form.get("file"), decisions);
    } catch (error) {
      if (!(error instanceof Error) || error.constructor === Error) console.error("Booking import failed", error);
      return { error: bookingImportErrorMessage(error) };
    }
    revalidatePath(`/company/${encodeURIComponent(slug)}/bookings`);
    revalidatePath(`/company/${encodeURIComponent(slug)}/bookings/import`);
    revalidatePath(`/company/${encodeURIComponent(slug)}/events`, "layout");
    revalidatePath("/admin/events");
    return { result };
  });
}
