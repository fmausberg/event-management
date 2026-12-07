"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { requestPasswordReset } from "@/app/(auth)/forgot-password/actions";
import { resetPassword, type ResetFormState } from "@/app/(auth)/reset-password/actions";

const input = "w-full rounded-lg border border-zinc-300 bg-white px-3 py-2.5 outline-none focus:ring-2 focus:ring-zinc-500 disabled:opacity-60 dark:border-zinc-700 dark:bg-zinc-950";
const button = "w-full rounded-lg bg-zinc-900 px-4 py-3 font-medium text-white hover:bg-zinc-700 disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300";

export function PasswordResetForm({ resetting = false }: { resetting?: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [request, requestAction, requesting] = useActionState<{ message?: string }, FormData>(requestPasswordReset, {});
  const [result, resetAction, resettingPassword] = useActionState<ResetFormState, FormData>(resetPassword, {});
  useEffect(() => {
    if (!resetting) return;
    const value = window.location.hash.slice(1);
    // Preserve the initial fragment across Strict Mode effect replay.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken(current => current ?? value);
    if (value) window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, [resetting]);
  return <div className="space-y-5">
    {!resetting && <form action={requestAction} className="space-y-5">
      <div><label htmlFor="reset-email" className="mb-2 block text-sm font-medium">E-Mail-Adresse</label><input id="reset-email" name="email" type="email" autoComplete="email" maxLength={254} required disabled={requesting} className={input} /></div>
      <button disabled={requesting} className={button}>{requesting ? "Bitte warten …" : "Reset-Link anfordern"}</button>
      {request.message && <p role="status" className="text-sm">{request.message}</p>}
    </form>}
    {resetting && token && !result.success && <form action={resetAction} className="space-y-5">
      <input type="hidden" name="token" value={token} />
      {(["password", "confirmPassword"] as const).map(name => <div key={name}>
        <label htmlFor={name} className="mb-2 block text-sm font-medium">{name === "password" ? "Neues Passwort" : "Passwort wiederholen"}</label>
        <input id={name} name={name} type="password" autoComplete="new-password" required disabled={resettingPassword} className={input} aria-invalid={!!result.errors?.[name]} aria-describedby={result.errors?.[name] ? `${name}-error` : undefined} />
        {result.errors?.[name] && <p id={`${name}-error`} role="alert" className="mt-2 text-sm text-red-700 dark:text-red-400">{result.errors[name]?.join(" ")}</p>}
      </div>)}
      <button disabled={resettingPassword} className={button}>{resettingPassword ? "Bitte warten …" : "Neues Passwort speichern"}</button>
    </form>}
    {resetting && token === "" && <p role="alert">Der Link ist ungültig. Bitte fordere einen neuen Reset-Link an.</p>}
    {result.message && <p role={result.success ? "status" : "alert"} className="text-sm">{result.message}</p>}
    {resetting && !result.success && <Link href="/forgot-password" className="block text-sm text-primary-700 underline dark:text-primary-300">Neuen Reset-Link anfordern</Link>}
    <Link href="/login" className="block text-sm text-primary-700 underline dark:text-primary-300">Zur Anmeldung</Link>
  </div>;
}
