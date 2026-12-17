import { deliverEventbritePublications } from "@/lib/eventbrite/publication";
import { deliverPendingEventbriteCapacity } from "@/lib/eventbrite/capacity";
import { reconcileVenueApprovals } from "@/lib/venues/confirmation";
import { reconcileVoucherRefunds } from "@/lib/payments/refund-reconciliation";

import { reconcileCancellationRefunds } from "@/lib/cancellations/refunds";

import { deliverCancellationMails } from "@/lib/cancellations/mail";

import { timingSafeEqual } from "node:crypto";

import { getPrisma } from "@/lib/db/prisma";

import { ensureCheckout } from "@/lib/payments/checkout";

import { applyCheckoutSession } from "@/lib/payments/fulfillment";

import { deliverPendingVenueConfirmations, deliverPendingTrainerConfirmations, deliverPendingCompanyNotifications, deliverPendingTicketMails } from "@/lib/tickets/outbox";

import { releaseExpiredVoucherReservation } from "@/lib/vouchers/service";

import { cancelAutomaticTrainerReminders, deliverPendingTrainerReminders, enqueueDueTrainerReminders } from "@/lib/trainers/reminders";

import { deliverPendingReviews, enqueueDueReviews } from "@/lib/reviews/invitations";

import { deliverPendingMarketingConfirmations } from "@/lib/email-preferences/service";
import { withAuditContext } from "@/lib/audit/context";



export const runtime = "nodejs";

export async function POST(request: Request) {

  const secret = process.env.PAYMENTS_CRON_SECRET;

  const actual = Buffer.from(request.headers.get("authorization") ?? "");

  const expected = Buffer.from(`Bearer ${secret}`);

  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return new Response("Unauthorized", { status: 401 });

  return withAuditContext({ actorType: "SYSTEM", source: "payments.reconcile" }, async () => {

  const db = getPrisma();

  const pending = await db.payment.findMany({ where: { status: "PENDING", createdAt: { lt: new Date(Date.now() - 60_000) } }, orderBy: { updatedAt: "asc" }, take: 50 });

  let failures = 0;

  for (const payment of pending) {

    try {

      const session = await ensureCheckout(payment);

      await applyCheckoutSession(session, payment.stripeAccountId);

    } catch { failures++; }

    // Rotate batches; a broken account must not starve later reservations.

    await db.payment.update({ where: { id: payment.id }, data: { updatedAt: new Date() } });

  }

  const voucherRefunds = await reconcileVoucherRefunds();

  failures += voucherRefunds.failures;

  const mails = await deliverPendingTicketMails();

  failures += (await deliverPendingTrainerConfirmations()).failures;
  failures += (await reconcileVenueApprovals()).failures;
  failures += (await deliverPendingVenueConfirmations()).failures;

  try { failures += (await deliverPendingCompanyNotifications()).failures; } catch { failures++; }

  try { failures += (await deliverEventbritePublications()).failures; } catch { failures++; }
  try { failures += (await deliverPendingEventbriteCapacity()).failures; } catch { failures++; }

  try { failures += (await deliverPendingMarketingConfirmations()).failures; } catch { failures++; }
  let reviews = { queued: 0, delivered: 0 };

  try {

    const queued = await enqueueDueReviews();

    const delivered = await deliverPendingReviews();

    reviews = { queued: queued.queued, delivered: delivered.delivered };

    failures += queued.failures + delivered.failures;

  } catch { failures++; console.error("Review reconciliation failed"); }

  let trainerReminders = { checked: 0, queued: 0, delivered: 0 };

  try {

    if (process.env.AUTO_TRAINER_REMINDERS_ENABLED === "true") {

      const queued = await enqueueDueTrainerReminders();

      const delivered = await deliverPendingTrainerReminders();

      trainerReminders = { checked: queued.checked, queued: queued.queued, delivered: delivered.delivered };

      failures += queued.failures + delivered.failures;

    } else {

      await cancelAutomaticTrainerReminders();

    }

  } catch {

    failures++;

    console.error("Trainer reminder reconciliation failed");

  }

  // Recovery for previously verified expiry with a stranded hold; never expire by clock.

  const expiredHolds = await db.booking.findMany({ where: { status: "EXPIRED",

    OR: [{ voucherRedemption: { is: { status: "RESERVED" } } }, { voucherBalanceUses: { some: { status: "RESERVED" } } }],

  }, select: { id: true }, orderBy: { updatedAt: "asc" }, take: 50 });

  for (const booking of expiredHolds) {

    const result = await releaseExpiredVoucherReservation(booking.id);

    if (!result.ok) failures++;

    await db.booking.update({ where: { id: booking.id }, data: { updatedAt: new Date() } });

  }

  failures += mails.failures;

  let cancellations = 0;

  try { cancellations = await reconcileCancellationRefunds(); failures += await deliverCancellationMails(); } catch { failures++; console.error("Cancellation reconciliation failed"); }

  return Response.json({ voucherRefunds: voucherRefunds.checked, cancellations, checked: pending.length, mails: mails.checked, trainerReminders, reviews, failures }, { status: failures ? 503 : 200 });

  });

}

