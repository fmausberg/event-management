"use server";
import { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { getPrisma } from "@/lib/db/prisma";
import { ensureCheckout } from "@/lib/payments/checkout";
import { getStripe } from "@/lib/payments/stripe";
import { applyCheckoutSession } from "@/lib/payments/fulfillment";
import { deliverPaymentMail } from "@/lib/payments/mail";
import { readAttributionForm, type StoredAttribution } from "@/lib/bookings/attribution";
import { readBookingConfirmationToken } from "@/lib/bookings/public-token";

export async function updateCheckout(token: string, cancel: boolean) {
  if (!/^[a-f0-9-]{36}$/.test(token)) throw new Error("Ungültige Buchung");
  const payment = await getPrisma().payment.findUnique({ where: { publicToken: token } });
  if (!payment) throw new Error("Ungültige Buchung");
  let url = `/booking/payment/${token}`;
  try {
    if (payment.status === "PENDING") {
      let session = await ensureCheckout(payment);
      if (cancel && session.status === "open") {
        try { await getStripe().checkout.sessions.expire(session.id, {}, { stripeAccount: payment.stripeAccountId }); }
        catch { /* A concurrent payment may have completed. Re-read before freeing seats. */ }
        session = await getStripe().checkout.sessions.retrieve(session.id, {}, { stripeAccount: payment.stripeAccountId });
      }
      await applyCheckoutSession(session, payment.stripeAccountId);
      if (!cancel && session.status === "open" && session.url) url = session.url;
    }
    await deliverPaymentMail(payment.id);
  } catch { url = `/booking/payment/${token}?error=1`; }
  redirect(url);
}

export type AttributionState = { message?: string };

/**
 * Survey step after booking: after the Stripe return (payment token) or after a
 * free booking (signed confirmation token). Saving or skipping both continue to
 * the status page; for paid bookings the checkout is first synced actively with
 * Stripe – the webhook stays the fallback for buyers who close the tab.
 */
export async function submitAttribution(token: string, _previous: AttributionState, form: FormData): Promise<AttributionState> {
  const db = getPrisma();
  const freeBookingId = readBookingConfirmationToken(token);
  const payment = freeBookingId ? null : /^[a-f0-9-]{36}$/.test(token) ? await db.payment.findUnique({ where: { publicToken: token }, select: { id: true, bookingId: true } }) : null;
  const bookingId = freeBookingId ?? payment?.bookingId;
  if (!bookingId) return { message: "Ungültige Buchung." };
  const skipped = form.get("intent") === "skip";
  let attribution: StoredAttribution;
  if (skipped) attribution = { version: 1, answeredAt: new Date().toISOString(), skipped: true };
  else {
    const parsed = readAttributionForm(form);
    if (!parsed.success) return { message: parsed.error.issues[0].message };
    // Detail fields only count for their own option (a hidden field may still hold text from an earlier choice).
    attribution = { version: 1, answeredAt: new Date().toISOString(), ...parsed.data,
      partnerAccount: parsed.data.source === "INSTAGRAM_PARTNER" ? parsed.data.partnerAccount : null,
      referrerName: parsed.data.source === "FRIENDS" ? parsed.data.referrerName : null };
  }
  // Answer once: a reload or second tab must not overwrite the first answer.
  await db.booking.updateMany({ where: { id: bookingId, attribution: { equals: Prisma.DbNull } }, data: { attribution } });
  if (payment) await syncCheckout(payment.id);
  redirect(`/booking/payment/${token}${skipped ? "" : "?survey=thanks"}`);
}

/** Read-only towards Stripe: never creates a new checkout session and never redirects back to Stripe. */
async function syncCheckout(paymentId: string) {
  try {
    const payment = await getPrisma().payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (payment.status === "PENDING" && payment.checkoutSessionId) {
      const session = await ensureCheckout(payment, { existingOnly: true });
      await applyCheckoutSession(session, payment.stripeAccountId);
    }
    await deliverPaymentMail(payment.id);
  } catch { /* The status page still offers "Zahlung prüfen"; webhook and scheduler retry. */ }
}
