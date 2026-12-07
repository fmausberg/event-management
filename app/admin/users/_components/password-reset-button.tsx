"use client";

import { useActionState } from "react";
import { sendUserPasswordReset, type UserRoleFormState } from "../actions";

export function PasswordResetButton({ userId }: { userId: string }) {
  const [state, action, pending] = useActionState<UserRoleFormState, FormData>(sendUserPasswordReset.bind(null, userId), {});
  return <form action={action}>
    <button disabled={pending} className="whitespace-nowrap rounded-lg border border-zinc-300 px-3 py-2 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:hover:bg-zinc-900">{pending ? "Wird versendet …" : "Passwort-Reset-Mail"}</button>
    {state.message && <p role={state.success ? "status" : "alert"} className={`mt-2 max-w-64 text-xs ${state.success ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300"}`}>{state.message}</p>}
  </form>;
}
