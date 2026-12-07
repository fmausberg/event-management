"use server";

import { consumePasswordReset } from "@/lib/auth/password-reset";
import { consumeAuthAttempt } from "@/lib/auth/rate-limit";
import { resetPasswordSchema, type AuthFormState } from "@/lib/auth/validation";

export type ResetFormState = AuthFormState & { success?: boolean };
export async function resetPassword(_previous: ResetFormState, form: FormData): Promise<ResetFormState> {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { errors: parsed.error.flatten().fieldErrors };
  const token = form.get("token");
  try {
    if (!await consumeAuthAttempt("all", "password-reset-global") ||
        !await consumeAuthAttempt(typeof token === "string" ? token : "", "password-reset-use")) {
      return { message: "Zu viele Versuche. Bitte warte 15 Minuten." };
    }
    if (typeof token === "string" && await consumePasswordReset(token, parsed.data.password, parsed.data.confirmPassword)) {
      return { success: true, message: "Dein Passwort wurde gespeichert. Du kannst dich mit dem neuen Passwort anmelden." };
    }
    return { message: "Der Link ist ungültig, abgelaufen oder bereits verwendet. Bitte fordere einen neuen Reset-Link an." };
  } catch { return { message: "Das Passwort konnte nicht gespeichert werden. Bitte versuche es erneut." }; }
}
