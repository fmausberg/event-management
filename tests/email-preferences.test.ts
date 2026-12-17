import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { confirmMarketingConsent, deliverPendingMarketingConfirmations, requestMarketingConsent, unsubscribe } from "@/lib/email-preferences/service";
import { createUnsubscribeToken, readUnsubscribeToken } from "@/lib/email-preferences/token";
import { decryptPaymentMail } from "@/lib/payments/mail";

const { db, deliver } = vi.hoisted(() => ({ deliver: vi.fn(), db: {
  marketingConsent: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn() },
  mailOutbox: { create: vi.fn(), findMany: vi.fn() }, emailOptOut: { upsert: vi.fn() },
} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/tickets/outbox", () => ({ deliverEncryptedMail: deliver }));
vi.mock("@/lib/auth/verification", () => ({ accountOrigin: () => "https://example.com" }));
type Tx = Parameters<typeof requestMarketingConsent>[0];
beforeEach(() => {
  vi.resetAllMocks(); vi.stubEnv("AUTH_SECRET", "email-preferences-test");
  db.marketingConsent.create.mockResolvedValue({ id: "consent" });
});
afterEach(() => vi.unstubAllEnvs());

it("stores only the token hash and mails working confirmation and unsubscribe links", async () => {
  await requestMarketingConsent(db as unknown as Tx, "ada@example.com", "BOOKING");
  const { confirmTokenHash } = db.marketingConsent.create.mock.calls[0][0].data;
  const mail = decryptPaymentMail(db.mailOutbox.create.mock.calls[0][0].data.encryptedMessage);
  const token = /email\/confirm#(\S+)/.exec(mail.text)![1];
  expect(confirmTokenHash).not.toBe(token);
  expect(readUnsubscribeToken(/email\/unsubscribe#(\S+)/.exec(mail.text)![1])).toEqual({ purpose: "MARKETING", email: "ada@example.com" });
  db.marketingConsent.findUnique.mockResolvedValue({ id: "consent", status: "PENDING" });
  db.marketingConsent.updateMany.mockResolvedValue({ count: 1 });
  expect(await confirmMarketingConsent(token)).toBe(true);
  expect(db.marketingConsent.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { confirmTokenHash } }));
});
it("does not ask confirmed addresses again", async () => {
  db.marketingConsent.findFirst.mockResolvedValue({ id: "existing" });
  await requestMarketingConsent(db as unknown as Tx, "ada@example.com", "BOOKING");
  expect(db.mailOutbox.create).not.toHaveBeenCalled();
});
it("rejects expired, revoked and malformed confirmations but accepts a repeated click", async () => {
  const token = "a".repeat(43);
  expect(await confirmMarketingConsent("short")).toBe(false);
  db.marketingConsent.findUnique.mockResolvedValue({ id: "consent", status: "REVOKED" });
  db.marketingConsent.updateMany.mockResolvedValue({ count: 0 });
  expect(await confirmMarketingConsent(token)).toBe(false);
  expect(db.marketingConsent.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "consent", status: "PENDING", confirmExpiresAt: { gt: expect.any(Date) } } }));
  db.marketingConsent.findUnique.mockResolvedValue({ id: "consent", status: "CONFIRMED" });
  expect(await confirmMarketingConsent(token)).toBe(true);
});
it("unsubscribes per purpose and rejects manipulated tokens", async () => {
  const marketing = createUnsubscribeToken("MARKETING", " ADA@example.com ");
  expect(await unsubscribe(marketing)).toBe("MARKETING");
  expect(db.marketingConsent.updateMany).toHaveBeenCalledWith({ where: { email: "ada@example.com", status: { in: ["PENDING", "CONFIRMED"] } }, data: { status: "REVOKED", revokedAt: expect.any(Date) } });
  expect(db.emailOptOut.upsert).not.toHaveBeenCalled();
  expect(await unsubscribe(createUnsubscribeToken("REVIEW_INVITATION", "ada@example.com"))).toBe("REVIEW_INVITATION");
  expect(db.emailOptOut.upsert).toHaveBeenCalledOnce();
  const forged = `${Buffer.from(JSON.stringify({ purpose: "MARKETING", email: "other@example.com" })).toString("base64url")}.${marketing.split(".")[1]}`;
  expect(await unsubscribe(forged)).toBeNull();
});
it("erases unconfirmed requests and delivers pending mails", async () => {
  db.mailOutbox.findMany.mockResolvedValue([{ id: "one" }, { id: "two" }]);
  deliver.mockRejectedValueOnce(new Error("SMTP"));
  expect(await deliverPendingMarketingConfirmations()).toEqual({ checked: 2, failures: 1 });
  expect(db.marketingConsent.deleteMany).toHaveBeenCalledWith({ where: { status: "PENDING", confirmExpiresAt: { lte: expect.any(Date) } } });
  expect(deliver).toHaveBeenCalledWith("two", "marketing");
});
