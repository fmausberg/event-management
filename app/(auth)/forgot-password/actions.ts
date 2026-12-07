"use server";

import { after } from "next/server";
import { emailSchema } from "@/lib/auth/validation";
import { consumeAuthAttempt } from "@/lib/auth/rate-limit";
import { sendPasswordReset } from "@/lib/auth/password-reset";

export async function requestPasswordReset(_previous: { message?: string }, form: FormData) {
  const parsed = emailSchema.safeParse(form.get("email"));
  if (!parsed.success) return { message: "Bitte gib eine gültige E-Mail-Adresse ein." };
  // No account lookup or SMTP roundtrip before the neutral response.
  after(async () => {
    try {
      const globalAllowed = await consumeAuthAttempt("all", "password-reset-global");
      const allowed = await consumeAuthAttempt(parsed.data, "password-reset");
      if (globalAllowed && allowed) await sendPasswordReset(parsed.data);
    } catch { console.error("Password reset email could not be sent."); }
  });
  return { message: "Falls ein Konto mit lokalem Passwort zu dieser Adresse existiert, erhältst du einen Reset-Link. Bitte prüfe auch den Spam-Ordner. Bei mehreren Versuchen warte bitte 15 Minuten." };
}
