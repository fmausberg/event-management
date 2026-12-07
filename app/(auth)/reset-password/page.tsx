import { SiteFrame } from "@/components/site-frame";
import { PasswordResetForm } from "@/components/password-reset-form";

export const metadata = { title: "Passwort zurücksetzen", robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export default function ResetPasswordPage() {
  return <SiteFrame><main className="flex flex-1 items-center justify-center bg-zinc-50 px-6 py-12 dark:bg-black"><section className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-6 sm:p-8 dark:border-zinc-800 dark:bg-zinc-950"><h1 className="mb-6 text-2xl font-semibold">Passwort zurücksetzen</h1><PasswordResetForm resetting /></section></main></SiteFrame>;
}
