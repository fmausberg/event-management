"use server";

import { revalidatePath } from "next/cache";
import { withSessionAudit } from "@/lib/audit/session";
import { AdminAccessError, requireAdmin } from "@/lib/auth/require-admin";
import { getPrisma } from "@/lib/db/prisma";
import { consumeAuthAttempt } from "@/lib/auth/rate-limit";
import { sendPasswordReset } from "@/lib/auth/password-reset";

export type UserRoleFormState = { success?: boolean; message?: string };

export async function sendUserPasswordReset(userId: string, _previous: UserRoleFormState, _data: FormData): Promise<UserRoleFormState> {
  void _previous;
  void _data;
  return withSessionAudit("admin/users.sendUserPasswordReset", async () => {
    try {
      const actor = await requireAdmin();
      if (typeof userId !== "string" || !userId.trim() || userId.length > 191) return { message: "Bitte wähle einen gültigen User." };
      if (!await consumeAuthAttempt(actor.id, "password-reset-admin") || !await consumeAuthAttempt("all", "password-reset-global")) return { message: "Zu viele Versuche. Bitte warte 15 Minuten." };
      const user = await getPrisma().user.findUnique({ where: { id: userId }, select: { email: true, passwordHash: true } });
      if (!user) return { message: "Dieser User existiert nicht mehr." };
      if (!user.passwordHash) return { message: "Dieses Konto hat kein lokales Passwort. Bitte die bisherige Anmeldemethode verwenden." };
      if (!await consumeAuthAttempt(user.email.trim().toLowerCase(), "password-reset")) return { message: "Zu viele Versuche für dieses Konto. Bitte warte 15 Minuten." };
      if (!await sendPasswordReset(user.email, userId)) return { message: "Für dieses Konto konnte kein Reset-Link ausgestellt werden. Bitte prüfe die bisherige Anmeldemethode und die E-Mail-Adresse." };
      return { success: true, message: "Die Passwort-Reset-Mail wurde zum Versand übergeben." };
    } catch (error) {
      if (error instanceof AdminAccessError) return { message: error.message };
      return { message: "Die Passwort-Reset-Mail konnte nicht versendet werden. Bitte versuche es erneut." };
    }
  });
}

export async function changeUserRole(userId: string, _previous: UserRoleFormState, data: FormData): Promise<UserRoleFormState> {
  return withSessionAudit("admin/users.changeUserRole", async () => {
    try {
      await requireAdmin();
      const role = data.get("role");
      if (typeof userId !== "string" || !userId.trim() || userId.length > 191 || (role !== "USER" && role !== "ADMIN")) {
        return { message: "Bitte wähle einen gültigen User und eine gültige Rolle." };
      }
      const result = await getPrisma().user.updateMany({ where: { id: userId }, data: { role } });
      if (!result.count) return { message: "Dieser User existiert nicht mehr." };
    } catch (error) {
      if (error instanceof AdminAccessError) return { message: error.message };
      return { message: "Die Rolle konnte nicht gespeichert werden. Bitte versuche es erneut." };
    }
    revalidatePath("/admin/users");
    revalidatePath("/", "layout");
    return { success: true, message: "Rolle wurde gespeichert." };
  });
}
