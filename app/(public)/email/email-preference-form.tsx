"use client";
import { useActionState, useEffect, useState } from "react";
import { confirmMarketing, unsubscribeEmail, type EmailPreferenceState } from "./actions";

const content = {
  confirm: { action: confirmMarketing, title: "Anmeldung bestätigen", button: "Anmeldung bestätigen", pending: "Wird bestätigt …",
    text: "Bestätige, dass du von der Event Yoga GmbH per E-Mail über Events, Angebote und Neuigkeiten informiert werden möchtest." },
  unsubscribe: { action: unsubscribeEmail, title: "Von E-Mails abmelden", button: "Abmelden", pending: "Wird abgemeldet …",
    text: "Nach der Abmeldung erhältst du keine weiteren E-Mails dieser Art. Buchungsbestätigungen und Tickets bekommst du weiterhin." },
};

/** Opening the link changes nothing, so mail scanners can neither confirm nor unsubscribe. */
export function EmailPreferenceForm({ mode }: { mode: keyof typeof content }) {
  const { action: serverAction, title, button, pending: pendingLabel, text } = content[mode];
  const [token, setToken] = useState<string | null>(null);
  const [state, action, pending] = useActionState<EmailPreferenceState, FormData>(serverAction, {});
  useEffect(() => {
    const value = window.location.hash.slice(1);
    // Preserve the first read when Strict Mode replays this effect after URL cleanup.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setToken((current) => current ?? value);
    if (value) window.history.replaceState(null, "", window.location.pathname);
  }, []);
  return <main className="mx-auto w-full max-w-lg flex-1 p-6 sm:p-10">
    <h1 className="text-2xl font-semibold">{title}</h1>
    <div className="mt-6 space-y-6">
      {token && !state.success && <form action={action} className="space-y-4">
        <p>{text}</p>
        <input type="hidden" name="token" value={token} />
        <button disabled={pending} className="rounded-lg bg-primary-600 px-4 py-2 text-white disabled:opacity-50">{pending ? pendingLabel : button}</button>
      </form>}
      {token === "" && <p role="alert">Der Link ist unvollständig. Bitte öffne den vollständigen Link aus deiner E-Mail.</p>}
      {state.message && <p role="status">{state.message}</p>}
    </div>
  </main>;
}
