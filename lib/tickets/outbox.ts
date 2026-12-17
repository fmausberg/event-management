import { currentVenueConfirmation } from "@/lib/venues/confirmation";
import { currentBatchTrainerConfirmation } from "@/lib/trainers/confirmation";
import "server-only";

import { mayDeliverCompanyMessage, type CompanyMessage } from "@/lib/companies/notifications";

import { randomUUID } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";

import { sendMail, type MailMessage } from "@/lib/mail";

import { encryptPaymentMail, decryptPaymentMail } from "@/lib/payments/mail";



type DeliveryWhere = {

  id: string; sentAt: null; lockToken?: string; availableAt?: { lte: Date };

  OR?: ({ lockedUntil: null } | { lockedUntil: { lt: Date } })[];

};

function deliveryStore(tx: Prisma.TransactionClient, kind: "ticket" | "review" | "company" | "trainerConfirmation" | "venueConfirmation" | "marketing") {

  return {

    updateMany: (args: { where: DeliveryWhere; data: Prisma.TicketMailUpdateManyMutationInput }) => kind === "ticket"

      ? tx.ticketMail.updateMany(args)

      : tx.mailOutbox.updateMany({ ...args, where: { ...args.where, kind: kind === "marketing" ? "MARKETING_CONFIRMATION" : kind === "company" ? "COMPANY_NOTIFICATION" : kind === "trainerConfirmation" ? "TRAINER_CONFIRMATION" : kind === "venueConfirmation" ? "VENUE_CONFIRMATION" : "EVENT_REVIEW", cancelledAt: null } }),

    findFirst: (args: { where: DeliveryWhere }) => kind === "ticket"

      ? tx.ticketMail.findFirst(args)

      : tx.mailOutbox.findFirst({ where: { ...args.where, kind: kind === "marketing" ? "MARKETING_CONFIRMATION" : kind === "company" ? "COMPANY_NOTIFICATION" : kind === "trainerConfirmation" ? "TRAINER_CONFIRMATION" : kind === "venueConfirmation" ? "VENUE_CONFIRMATION" : "EVENT_REVIEW", cancelledAt: null } }),

  };

}



export async function enqueueInitialTicketMail(tx: Prisma.TransactionClient, bookingId: string, message: MailMessage, paymentId?: string) {

  return tx.ticketMail.create({ data: { bookingId, paymentId, requestKey: `initial:${bookingId}`, encryptedMessage: encryptPaymentMail(message) } });

}



/** Lease + fencing token: another worker cannot claim a live job or finalize it. */

export async function deliverTicketMail(id: string) {

  try {

    return await deliverEncryptedMail(id, "ticket");

  } finally {

    // All direct, free and paid booking flows use this entry point after commit.

    // Company delivery must not depend on a scheduled reconciliation run or

    // change the outcome of the customer's independent ticket delivery.

    try {

      const mail = await getPrisma().ticketMail.findUnique({ where: { id }, select: { bookingId: true } });

      if (mail) await deliverPendingCompanyNotifications(mail.bookingId);

    } catch {

      console.error("[mail:outbox] Immediate Company delivery failed; reconciliation will retry", { id });

    }

  }

}



/** Shared encrypted-payload delivery, retry and fencing for tickets, reviews and Company notifications. */

export async function deliverEncryptedMail(id: string, kind: "ticket" | "review" | "company" | "trainerConfirmation" | "venueConfirmation" | "marketing") {

  const db = getPrisma();

  const outbox = deliveryStore(db, kind);

  const now = new Date();

  const lockToken = randomUUID();

  const lock = await outbox.updateMany({

    where: { id, sentAt: null, availableAt: { lte: now }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },

    data: { lockToken, lockedUntil: new Date(now.getTime() + 5 * 60_000), attempts: { increment: 1 } },

  });

  if (!lock.count) return false;

  let attempts = 1;

  try {

    const mail = await outbox.findFirst({ where: { id, lockToken, sentAt: null } });

    if (!mail?.encryptedMessage) throw new Error("Missing payload or lease");

    attempts = mail.attempts;

    if (kind === "review") {

      const review = await db.eventReview.findFirst({ where: { mail: { is: { id } } }, include: { event: true, ticket: true } });

      const optedOut = review && await db.emailOptOut.findUnique({ where: { email_kind: { email: review.recipientEmail, kind: "REVIEW_INVITATION" } }, select: { id: true } });
      if (!review || optedOut || review.expiresAt <= now || review.submittedAt) {

        await db.mailOutbox.updateMany({ where: { id, lockToken, sentAt: null }, data: { cancelledAt: now, encryptedMessage: null, lockToken: null, lockedUntil: null } });

        return false;

      }

      if (!review.event.endsAt || review.event.endsAt > now || !["PUBLISHED", "COMPLETED"].includes(review.event.status) || !review.ticket.checkedInAt) throw new Error("Not eligible");

    }

    const message: CompanyMessage & { venueConfirmation?: { approvalIds: string[]; companyId: string }; trainerConfirmation?: { assignmentId?: string; assignmentIds?: string[]; companyId: string } } = decryptPaymentMail(mail.encryptedMessage);

    if (kind === "trainerConfirmation") {

      const context = message.trainerConfirmation;

      const batchMessage = context?.assignmentIds
        ? await currentBatchTrainerConfirmation(db, context.companyId, context.assignmentIds, message.to, now) : null;
      const assignment = context?.assignmentId ? await db.eventTrainer.findFirst({ where: {
        id: context.assignmentId, responseStatus: "PENDING", respondedAt: null, trainer: { companyId: context.companyId, email: { equals: message.to, mode: "insensitive" } },
        event: { companyId: context.companyId, status: "PENDING_TRAINER_CONFIRMATION", endsAt: { gt: now } },
      }, select: { id: true } }) : null;
      if (!batchMessage && !assignment) {
        await db.mailOutbox.updateMany({ where: { id, lockToken, sentAt: null }, data: { cancelledAt: now, encryptedMessage: null, lockToken: null, lockedUntil: null } });
        return false;
      }
      if (batchMessage) Object.assign(message, batchMessage);
    }

    if (kind === "venueConfirmation") {
      const context = message.venueConfirmation;
      const current = context ? await currentVenueConfirmation(db, context.approvalIds, context.companyId, message.to, now) : null;
      if (!current) {
        await db.mailOutbox.updateMany({ where: { id, lockToken, sentAt: null }, data: { cancelledAt: now, encryptedMessage: null, lockToken: null, lockedUntil: null } });
        return false;
      }
      Object.assign(message, current);
    }

    if (kind === "marketing" && !await db.marketingConsent.findFirst({ where: {
      id: mail.requestKey.replace(/^marketing-confirmation:/, ""), status: "PENDING", confirmExpiresAt: { gt: now },
    }, select: { id: true } })) {
      await db.mailOutbox.updateMany({ where: { id, lockToken, sentAt: null }, data: { cancelledAt: now, encryptedMessage: null, lockToken: null, lockedUntil: null } });
      return false;
    }

    if (kind === "company" && !await mayDeliverCompanyMessage(db, message)) {

      await db.mailOutbox.updateMany({ where: { id, lockToken, sentAt: null }, data: { cancelledAt: new Date(), encryptedMessage: null, lockToken: null, lockedUntil: null } });

      return false;

    }

    const { companyNotification: _context, customerNotification: _customer, trainerConfirmation: _trainerContext, venueConfirmation: _venueContext, ...payload } = message;

    await sendMail(payload);

    const finalize = async (tx: Prisma.TransactionClient) => {

      const sentAt = new Date();

      const target = deliveryStore(tx, kind);

      const saved = await target.updateMany({ where: { id, lockToken, sentAt: null },

        data: { sentAt, encryptedMessage: null, lockedUntil: null, lockToken: null, lastError: null } });

      if (!saved.count) throw new Error("Lease lost");

      if (kind === "review") await tx.eventReview.updateMany({ where: { mail: { is: { id } } }, data: { sentAt } });

    };

    if (kind === "review") await db.$transaction(finalize);

    else await finalize(db);

    return true;

  } catch {

    await outbox.updateMany({ where: { id, lockToken, sentAt: null }, data: {

      lockedUntil: null, lockToken: null, lastError: "DELIVERY_FAILED",

      availableAt: new Date(Date.now() + Math.min(3600, 30 * 2 ** Math.min(attempts - 1, 7)) * 1000),

    } });

    console.error("[mail:outbox] Delivery failed", { id, kind });

    throw new Error(kind === "ticket" ? "Ticket mail delivery failed" : "Review mail delivery failed");

  }

}



export async function deliverPendingTicketMails() {

  const now = new Date();

  const mails = await getPrisma().ticketMail.findMany({ where: { sentAt: null, availableAt: { lte: now }, OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }] },

    select: { id: true }, take: 50, orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }] });

  let failures = 0;

  for (const mail of mails) { try { await deliverTicketMail(mail.id); } catch { failures++; } }

  return { checked: mails.length, failures };

}



export async function deliverPendingCompanyNotifications(bookingId?: string) {

  const now = new Date();

  const mails = await getPrisma().mailOutbox.findMany({ where: {

    kind: "COMPANY_NOTIFICATION", sentAt: null, cancelledAt: null, availableAt: { lte: now },

    ...(bookingId ? { requestKey: { startsWith: `company-booking:${bookingId}:` } } : {}),

    OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],

  }, select: { id: true }, take: 50, orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }] });

  let failures = 0;

  for (const mail of mails) { try { await deliverEncryptedMail(mail.id, "company"); } catch { failures++; } }

  return { checked: mails.length, failures };

}



/** Uses the same durable retry/lease worker as the other encrypted messages. */

export async function deliverPendingTrainerConfirmations() {

  try {

    const now = new Date();

    const mails = await getPrisma().mailOutbox.findMany({ where: {

      kind: "TRAINER_CONFIRMATION", sentAt: null, cancelledAt: null, availableAt: { lte: now },

      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],

    }, select: { id: true }, take: 50, orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }] });

    let failures = 0;

    for (const mail of mails) { try { await deliverEncryptedMail(mail.id, "trainerConfirmation"); } catch { failures++; } }

    return { checked: mails.length, failures };

  } catch {

    console.error("[trainer-confirmation:outbox] Delivery deferred to reconciliation");

    return { checked: 0, failures: 1 };

  }

}


export async function deliverPendingVenueConfirmations() {
  try {
    const now = new Date();
    const mails = await getPrisma().mailOutbox.findMany({ where: {
      kind: "VENUE_CONFIRMATION", sentAt: null, cancelledAt: null, availableAt: { lte: now },
      OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
    }, select: { id: true }, take: 50, orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }] });
    let failures = 0;
    for (const mail of mails) { try { await deliverEncryptedMail(mail.id, "venueConfirmation"); } catch { failures++; } }
    return { checked: mails.length, failures };
  } catch { console.error("[venue-confirmation:outbox] Delivery deferred to reconciliation"); return { checked: 0, failures: 1 }; }
}
