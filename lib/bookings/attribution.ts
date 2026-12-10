import { z } from "zod";

// "Wie bist du auf uns aufmerksam geworden?" – asked once after returning from Stripe Checkout.
export const attributionSources = [
  ["INSTAGRAM_EVENT", "Instagram (event_yoga Account)"],
  ["INSTAGRAM_PARTNER", "Instagram (Partner-Account, z. B. ein Yoga-Studio)"],
  ["NEWSLETTER", "Newsletter"],
  ["FRIENDS", "Freunde / Empfehlung"],
  ["GOOGLE", "Google-Suche"],
  ["RAUSGEGANGEN", "Rausgegangen.de"],
  ["EVENTBRITE", "Eventbrite"],
] as const;

export type AttributionSource = (typeof attributionSources)[number][0];

const optionalText = (max: number) => z.string().trim().max(max, `Bitte höchstens ${max} Zeichen eingeben.`).transform(value => value || null);

export const attributionSchema = z.object({
  source: z.enum(attributionSources.map(([value]) => value) as [AttributionSource, ...AttributionSource[]]).nullable(),
  partnerAccount: optionalText(100),
  referrerName: optionalText(100),
  comment: optionalText(1000),
}).refine(value => value.source || value.comment, { message: "Bitte eine Option wählen oder kurz etwas eintragen – oder auf „Überspringen“ klicken." });

/** Stored as Booking.attribution. Versioned so the shape can evolve without a migration. */
export type StoredAttribution =
  | { version: 1; answeredAt: string; source: AttributionSource | null; partnerAccount: string | null; referrerName?: string | null; comment: string | null }
  | { version: 1; answeredAt: string; skipped: true };

export function readAttributionForm(form: FormData) {
  const source = form.get("source");
  return attributionSchema.safeParse({
    source: typeof source === "string" && source ? source : null,
    partnerAccount: String(form.get("partnerAccount") ?? ""),
    referrerName: String(form.get("referrerName") ?? ""),
    comment: String(form.get("comment") ?? ""),
  });
}
