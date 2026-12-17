"use server";
import { confirmMarketingConsent, unsubscribe } from "@/lib/email-preferences/service";

export type EmailPreferenceState = { success?: boolean; message?: string };
const failure = { message: "Das hat gerade nicht geklappt. Bitte versuche es erneut." };

export async function confirmMarketing(_previous: EmailPreferenceState, form: FormData): Promise<EmailPreferenceState> {
  try {
    return await confirmMarketingConsent(form.get("token"))
      ? { success: true, message: "Danke! Deine Anmeldung ist bestätigt. Du kannst dich jederzeit über den Abmeldelink in unseren E-Mails abmelden." }
      : { message: "Der Link ist ungültig oder abgelaufen. Du kannst dich bei deiner nächsten Buchung erneut anmelden." };
  } catch { return failure; }
}

export async function unsubscribeEmail(_previous: EmailPreferenceState, form: FormData): Promise<EmailPreferenceState> {
  try {
    const purpose = await unsubscribe(form.get("token"));
    if (!purpose) return { message: "Der Abmeldelink ist ungültig. Bitte öffne den vollständigen Link aus deiner E-Mail." };
    return { success: true, message: purpose === "MARKETING"
      ? "Du bist abgemeldet und erhältst keine Neuigkeiten mehr per E-Mail."
      : "Du bist abgemeldet und erhältst keine Bewertungsanfragen mehr." };
  } catch { return failure; }
}
