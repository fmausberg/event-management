"use client";
import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import type { CandidateEvent, EventDecision, ImportPreview, PreviewBooking, PreviewEvent } from "@/lib/booking-imports/service";
import { previewBookingImport, runBookingImport, type ImportState } from "./actions";

const card = "rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-950";
const primary = "rounded-xl bg-primary-600 px-4 py-3 text-sm font-semibold text-white hover:bg-primary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 disabled:opacity-40";
const secondary = "rounded-xl border border-zinc-300 px-4 py-3 text-sm font-medium hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-primary-600 disabled:opacity-40 dark:border-zinc-600 dark:hover:bg-zinc-800";
const field = "w-full rounded-lg border border-zinc-300 bg-transparent px-3 py-2 dark:border-zinc-700";
const dateTime = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium", timeStyle: "short", timeZone: "Europe/Berlin" });
const shortDate = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short", timeZone: "Europe/Berlin" });
const formatDate = (value: string | null) => value ? `${dateTime.format(new Date(value))} Uhr` : "Termin offen";
const candidateLabel = (event: CandidateEvent) => `${event.name || "Unbenannter Entwurf"} · ${event.beginsAt ? shortDate.format(new Date(event.beginsAt)) : "Termin offen"}${event.venueName ? ` · ${event.venueName}` : ""}`;

type Choice = "" | "import" | "create" | "skip" | `assign:${string}`;
type Action = { label: string; tone: string; reason?: string };

function initialChoice(event: PreviewEvent, candidates: Map<string, CandidateEvent>): Choice {
  if (event.match) return "import";
  // Preselect only an event at exactly the same start; anything vaguer needs a human decision.
  const best = candidates.get(event.suggestionIds[0] ?? "");
  return best?.beginsAt && Math.abs(new Date(best.beginsAt).getTime() - new Date(event.beginsAt).getTime()) < 60_000 ? `assign:${best.id}` : "";
}

function targetOf(choice: Choice, event: PreviewEvent): string | null | undefined {
  if (choice === "import") return event.match?.eventId;
  if (choice.startsWith("assign:")) return choice.slice(7);
  if (choice === "create") return null; // new event: no existing booking can belong to it
  return undefined;
}

function bookingAction(booking: PreviewBooking, target: string | null | undefined): Action {
  if (target === undefined) return { label: "Übersprungen", tone: "bg-zinc-200 text-zinc-700" };
  const before = booking.existing;
  if (!before) return { label: "Neu", tone: "bg-green-100 text-green-800" };
  if (before.blocked) return { label: "Konflikt", tone: "bg-red-100 text-red-800", reason: before.blocked };
  if (before.eventId !== target) return { label: "Konflikt", tone: "bg-red-100 text-red-800", reason: "Bereits einem anderen Event zugeordnet." };
  const changed = before.quantity !== booking.quantity || before.status !== booking.status || before.customerName !== booking.customerName || before.customerEmail !== booking.customerEmail || (booking.bookedAt !== null && booking.bookedAt !== before.bookedAt);
  return changed ? { label: "Aktualisieren", tone: "bg-yellow-100 text-yellow-800" } : { label: "Unverändert", tone: "bg-zinc-200 text-zinc-700" };
}

function decisionFor(choice: Choice): EventDecision | null {
  if (choice === "import" || choice === "create" || choice === "skip") return { action: choice };
  if (choice.startsWith("assign:")) return { action: "assign", eventId: choice.slice(7) };
  return null;
}

function EventRow({ event, choice, onChoice, candidates, disabled }: { event: PreviewEvent; choice: Choice; onChoice: (choice: Choice) => void; candidates: Map<string, CandidateEvent>; disabled: boolean }) {
  const target = targetOf(choice, event);
  const actions = event.bookings.map(booking => bookingAction(booking, target));
  const seats = event.bookings.filter(booking => booking.status === "CONFIRMED").reduce((sum, booking) => sum + booking.quantity, 0);
  const matched = event.match ? candidates.get(event.match.eventId) : undefined;
  const suggestions = event.suggestionIds.map(id => candidates.get(id)).filter((item): item is CandidateEvent => !!item);
  const others = [...candidates.values()].filter(item => !event.suggestionIds.includes(item.id));
  const counts = actions.reduce<Record<string, number>>((sum, action) => ({ ...sum, [action.label]: (sum[action.label] ?? 0) + 1 }), {});
  return <li className="border-t border-zinc-200 py-4 first:border-t-0 dark:border-zinc-800">
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <p className="font-medium">{event.name}</p>
        <p className="text-sm text-zinc-500">{formatDate(event.beginsAt)}{event.venueName ? ` · ${event.venueName}` : ""}</p>
        <p className="mt-1 text-sm">{event.bookings.length} {event.bookings.length === 1 ? "Buchung" : "Buchungen"} · {seats} {seats === 1 ? "Platz" : "Plätze"}</p>
      </div>
      <div className="min-w-0">
        {event.match ? <>
          <p className="text-sm"><span className="mr-2 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">{event.match.kind === "mapped" ? "Verknüpft" : "Gefunden"}</span>{matched ? candidateLabel(matched) : "Bestehendes Event"}</p>
          {event.match.kind === "exact" && <p className="mt-1 text-xs text-zinc-500">Über Name und Startzeit erkannt. Die Zuordnung wird für künftige Importe gespeichert.</p>}
        </> : <p className="text-sm"><span className="mr-2 rounded-full bg-yellow-100 px-2 py-0.5 text-xs font-medium text-yellow-800">Nicht gefunden</span>Kein Event mit diesem Namen und dieser Startzeit.</p>}
        <label className="mt-2 block text-sm">Aktion
          <select value={choice} disabled={disabled} onChange={change => onChoice(change.target.value as Choice)} className={`mt-1 ${field} ${choice === "" ? "border-yellow-500" : ""}`}>
            {event.match ? <option value="import">Buchungen importieren</option> : <>
              <option value="" disabled>Bitte wählen …</option>
              {suggestions.length > 0 && <optgroup label="Vorschläge am selben Tag">{suggestions.map(item => <option key={item.id} value={`assign:${item.id}`}>Zuordnen: {candidateLabel(item)}</option>)}</optgroup>}
              <option value="create">Neues Event als Entwurf anlegen</option>
              {others.length > 0 && <optgroup label="Anderes Event zuordnen">{others.map(item => <option key={item.id} value={`assign:${item.id}`}>{candidateLabel(item)}</option>)}</optgroup>}
            </>}
            <option value="skip">Überspringen</option>
          </select>
        </label>
        {event.missingCount > 0 && <p className="mt-2 text-xs text-zinc-500">{event.missingCount} früher importierte {event.missingCount === 1 ? "Buchung fehlt" : "Buchungen fehlen"} in dieser Datei. Sie werden nicht storniert.</p>}
      </div>
    </div>
    <details className="mt-3">
      <summary className="cursor-pointer text-sm underline">Buchungen anzeigen ({Object.entries(counts).map(([label, count]) => `${count} ${label.toLowerCase()}`).join(" · ")})</summary>
      <div role="region" tabIndex={0} aria-label={`Buchungen ${event.name}`} className="mt-2 overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-zinc-100 text-xs dark:bg-zinc-900"><tr><th className="px-3 py-2">Zeile</th><th className="px-3 py-2">Person</th><th className="px-3 py-2">Plätze</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Gebucht</th><th className="px-3 py-2">Aktion</th></tr></thead>
          <tbody>{event.bookings.map((booking, index) => <tr key={booking.externalBookingId} className="border-t border-zinc-200 dark:border-zinc-800">
            <td className="px-3 py-2 tabular-nums">{booking.line}</td>
            <td className="px-3 py-2">{booking.customerName ?? "—"}<p className="text-xs text-zinc-500">{booking.customerEmail ?? ""}</p></td>
            <td className="px-3 py-2 tabular-nums">{booking.quantity}</td>
            <td className="px-3 py-2">{booking.status === "CONFIRMED" ? "Bestätigt" : "Storniert"}</td>
            <td className="px-3 py-2 whitespace-nowrap">{booking.bookedAt ? shortDate.format(new Date(booking.bookedAt)) : "—"}</td>
            <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${actions[index].tone}`}>{actions[index].label}</span>{actions[index].reason && <p className="mt-1 text-xs text-red-700 dark:text-red-300">{actions[index].reason}</p>}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>
  </li>;
}

function Result({ result, slug, onReset }: { result: NonNullable<ImportState["result"]>; slug: string; onReset: () => void }) {
  const stats: [string, number][] = [["Neu importiert", result.created], ["Aktualisiert", result.updated], ["Unverändert", result.unchanged], ["Konflikte übersprungen", result.conflicts], ["Neue Events (Entwurf)", result.createdEvents], ["Events übersprungen", result.skippedEvents], ["Fehlerhafte Zeilen", result.rowErrors]];
  return <section className={card} aria-live="polite">
    <h2 className="text-lg font-semibold">Import #{result.importNumber} abgeschlossen</h2>
    <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">{stats.map(([label, value]) => <div key={label} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800"><dt className="text-xs text-zinc-500">{label}</dt><dd className="text-2xl font-semibold tabular-nums">{value}</dd></div>)}</dl>
    {result.createdEvents > 0 && <p className="mt-4 text-sm">Neu angelegte Events sind Entwürfe. Bitte Ort, Trainer, Plätze und Preis unter <Link className="underline" href={`/company/${encodeURIComponent(slug)}/events`}>Veranstaltungen</Link> ergänzen.</p>}
    <div className="mt-6 flex flex-wrap gap-3"><Link href={`/company/${encodeURIComponent(slug)}/bookings`} className={primary}>Zu den Buchungen</Link><button type="button" onClick={onReset} className={secondary}>Weitere Datei importieren</button></div>
  </section>;
}

export function BookingImportWizard({ slug }: { slug: string }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [result, setResult] = useState<ImportState["result"]>();
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const candidates = useMemo(() => new Map((preview?.candidates ?? []).map(item => [item.id, item])), [preview]);

  function reset() { setFile(null); setPreview(null); setChoices({}); setResult(undefined); setError(""); }

  function loadPreview(selected: File) {
    setError(""); setPreview(null); setResult(undefined);
    if (selected.size > 5 * 1024 * 1024) { setError("Die Datei ist größer als 5 MB."); return; }
    const form = new FormData(); form.set("file", selected);
    start(async () => {
      const state = await previewBookingImport(slug, form);
      if (state.error || !state.preview) { setError(state.error ?? "Die Vorschau konnte nicht erstellt werden."); return; }
      const map = new Map(state.preview.candidates.map(item => [item.id, item]));
      setChoices(Object.fromEntries(state.preview.events.map(event => [event.key, initialChoice(event, map)])));
      setPreview(state.preview);
    });
  }

  const open = preview?.events.filter(event => !choices[event.key]) ?? [];
  const errors = preview?.issues.filter(issue => issue.kind === "error") ?? [];
  const warnings = preview?.issues.filter(issue => issue.kind === "warning") ?? [];

  function submit() {
    if (!file || !preview || open.length) return;
    const decisions = Object.fromEntries(preview.events.map(event => [event.key, decisionFor(choices[event.key])]));
    const form = new FormData(); form.set("file", file); form.set("decisions", JSON.stringify(decisions));
    setError("");
    start(async () => {
      const state = await runBookingImport(slug, form);
      if (state.error || !state.result) { setError(state.error ?? "Der Import ist fehlgeschlagen."); return; }
      setResult(state.result); setPreview(null);
    });
  }

  if (result) return <Result result={result} slug={slug} onReset={reset} />;

  return <fieldset disabled={pending} aria-busy={pending} className="flex min-w-0 flex-col gap-6">
    <section className={card}>
      <h2 className="text-lg font-semibold">1. Datei hochladen</h2>
      <p className="mt-1 text-sm text-zinc-500">Die Plattform wird an den Spalten erkannt. Excel-Exporte (Oeticket, Rausgegangen) bitte vorher als CSV speichern. Es werden keine Beträge importiert, und bestehende Buchungen werden nie automatisch storniert.</p>
      <label className="mt-4 block max-w-md text-sm">CSV-Datei
        <input type="file" accept=".csv,.txt,text/csv" className={`mt-1 ${field}`} onChange={change => { const selected = change.target.files?.[0] ?? null; setFile(selected); if (selected) loadPreview(selected); }} />
      </label>
      {pending && !preview && <p role="status" className="mt-3 text-sm">Datei wird analysiert …</p>}
      {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
    </section>

    {preview && <>
      <section className={card}>
        <h2 className="text-lg font-semibold">2. Events zuordnen</h2>
        <p className="mt-1 text-sm text-zinc-500">{preview.label} · {preview.fileName} · {preview.rowCount} Zeilen · {preview.events.length} Events</p>
        {!preview.events.length ? <p className="mt-4 text-sm">Die Datei enthält keine importierbaren Buchungen.</p>
          : <ul className="mt-2">{preview.events.map(event => <EventRow key={event.key} event={event} candidates={candidates} disabled={pending} choice={choices[event.key] ?? ""} onChoice={choice => setChoices(current => ({ ...current, [event.key]: choice }))} />)}</ul>}
      </section>

      {(errors.length > 0 || warnings.length > 0) && <section className={card}>
        <h2 className="text-lg font-semibold">Hinweise zur Datei</h2>
        {errors.length > 0 && <p className="mt-1 text-sm text-red-700 dark:text-red-300">{errors.length} {errors.length === 1 ? "Zeile wird" : "Zeilen werden"} wegen Fehlern nicht importiert.</p>}
        <ul className="mt-3 space-y-1 text-sm">{[...errors, ...warnings].slice(0, 200).map((issue, index) => <li key={index}><span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-medium ${issue.kind === "error" ? "bg-red-100 text-red-800" : "bg-yellow-100 text-yellow-800"}`}>{issue.line ? `Zeile ${issue.line}` : "Datei"}</span>{issue.message}</li>)}</ul>
      </section>}

      <section className={card}>
        <h2 className="text-lg font-semibold">3. Importieren</h2>
        {open.length > 0 && <p role="status" className="mt-1 text-sm text-yellow-800 dark:text-yellow-300">Bitte für {open.length} {open.length === 1 ? "Event" : "Events"} eine Aktion wählen.</p>}
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="button" className={primary} disabled={pending || open.length > 0 || !preview.events.length} onClick={submit}>{pending ? "Wird importiert …" : "Import starten"}</button>
          <button type="button" className={secondary} onClick={reset}>Abbrechen</button>
        </div>
        {error && <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-300">{error}</p>}
      </section>
    </>}
  </fieldset>;
}
