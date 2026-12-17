"use client";
import { useActionState, useState } from "react";
import { PrivacyNotice } from "@/components/legal-links";
import { attributionSources } from "@/lib/bookings/attribution";
import { submitAttribution, type AttributionState } from "./actions";

const field = "mt-1 w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700";

export function AttributionForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState<AttributionState, FormData>(submitAttribution.bind(null, token), {});
  const [source, setSource] = useState("");
  return <form action={action} className="space-y-4" aria-busy={pending}>
    <fieldset disabled={pending} className="space-y-4">
      <fieldset className="space-y-2">
        <legend className="font-medium">Wie bist du auf uns aufmerksam geworden?</legend>
        {attributionSources.map(([value, label]) => <label key={value} className="flex items-start gap-2">
          <input type="radio" name="source" value={value} checked={source === value} onChange={() => setSource(value)} className="mt-1" />
          <span>{label}</span>
        </label>)}
      </fieldset>
      {source === "INSTAGRAM_PARTNER" && <label className="block">Welcher Account? <span className="text-sm text-zinc-500">(optional)</span>
        <input name="partnerAccount" maxLength={100} placeholder="@studio-name" className={field} />
      </label>}
      {source === "FRIENDS" && <label className="block">Wie schön! Möchtest du uns den Namen deines Freundes oder deiner Freundin nennen? <span className="text-sm text-zinc-500">(optional)</span>
        <input name="referrerName" maxLength={100} autoComplete="off" className={field} />
      </label>}
      <label className="block">Möchtest du uns noch etwas mitteilen? <span className="text-sm text-zinc-500">(optional)</span>
        <textarea name="comment" maxLength={1000} rows={3} className={field} />
      </label>
      {state.message && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{state.message}</p>}
      <div className="flex flex-wrap items-center gap-4">
        <button name="intent" value="save" className="inline-flex items-center justify-center rounded-lg bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-green-700 disabled:opacity-50">{pending ? "Wird gespeichert …" : "Speichern"}</button>
        <button name="intent" value="skip" formNoValidate className="px-2 py-2 text-sm underline">Überspringen</button>
      </div>
      <PrivacyNotice />
    </fieldset>
  </form>;
}
