import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import { accountOrigin } from "@/lib/auth/verification";
import { MARKETING_CONSENT_TEXT, MARKETING_CONSENT_VERSION } from "@/lib/legal";
import { marketingConfirmation } from "@/lib/mail/templates/marketing-confirmation";
import { encryptPaymentMail } from "@/lib/payments/mail";
import { deliverEncryptedMail } from "@/lib/tickets/outbox";
import { readUnsubscribeToken, unsubscribeLink } from "./token";

const CONFIRM_LIFETIME_MS = 7 * 24 * 60 * 60_000;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

/** Double opt-in: the address must not receive marketing before status CONFIRMED. */
export async function requestMarketingConsent(tx: Prisma.TransactionClient, email: string, source: "BOOKING") {
  if (await tx.marketingConsent.findFirst({ where: { email, status: "CONFIRMED" }, select: { id: true } })) return;
  const token = randomBytes(32).toString("base64url");
  const consent = await tx.marketingConsent.create({ data: {
    email, source, textVersion: MARKETING_CONSENT_VERSION, consentText: MARKETING_CONSENT_TEXT,
    confirmTokenHash: digest(token), confirmExpiresAt: new Date(Date.now() + CONFIRM_LIFETIME_MS),
  }, select: { id: true } });
  await tx.mailOutbox.create({ data: { kind: "MARKETING_CONFIRMATION", requestKey: `marketing-confirmation:${consent.id}`,
    encryptedMessage: encryptPaymentMail({ to: email, ...marketingConfirmation(`${accountOrigin()}/email/confirm#${token}`, unsubscribeLink("MARKETING", email)) }),
  } });
}

export async function confirmMarketingConsent(token: unknown) {
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return false;
  const db = getPrisma();
  const now = new Date();
  const consent = await db.marketingConsent.findUnique({ where: { confirmTokenHash: digest(token) }, select: { id: true, status: true } });
  if (!consent) return false;
  if (consent.status === "CONFIRMED") return true;
  const confirmed = await db.marketingConsent.updateMany({
    where: { id: consent.id, status: "PENDING", confirmExpiresAt: { gt: now } }, data: { status: "CONFIRMED", confirmedAt: now },
  });
  return confirmed.count === 1;
}

/** Returns the purpose that was switched off, or null for an invalid link. Safe to repeat. */
export async function unsubscribe(token: unknown) {
  const payload = readUnsubscribeToken(token);
  if (!payload) return null;
  const { email, purpose } = payload;
  if (purpose === "MARKETING") {
    await getPrisma().marketingConsent.updateMany({ where: { email, status: { in: ["PENDING", "CONFIRMED"] } }, data: { status: "REVOKED", revokedAt: new Date() } });
  } else {
    await getPrisma().emailOptOut.upsert({ where: { email_kind: { email, kind: purpose } }, create: { email, kind: purpose }, update: {} });
  }
  return purpose;
}

/** Cron: sends confirmation mails and erases requests that were never confirmed. */
export async function deliverPendingMarketingConfirmations() {
  const db = getPrisma();
  const now = new Date();
  await db.marketingConsent.deleteMany({ where: { status: "PENDING", confirmExpiresAt: { lte: now } } });
  const mails = await db.mailOutbox.findMany({ where: {
    kind: "MARKETING_CONFIRMATION", sentAt: null, cancelledAt: null, availableAt: { lte: now },
    OR: [{ lockedUntil: null }, { lockedUntil: { lt: now } }],
  }, select: { id: true }, take: 50, orderBy: [{ availableAt: "asc" }, { createdAt: "asc" }] });
  let failures = 0;
  for (const mail of mails) { try { await deliverEncryptedMail(mail.id, "marketing"); } catch { failures++; } }
  return { checked: mails.length, failures };
}
