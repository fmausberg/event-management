import { beforeEach, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { consumePasswordReset, sendPasswordReset } from "@/lib/auth/password-reset";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { sendMail } from "@/lib/mail";

const { db } = vi.hoisted(() => ({ db: {
  $transaction: vi.fn(), user: { findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  passwordResetToken: { upsert: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
} }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/mail", () => ({ sendMail: vi.fn() }));

const token = "a".repeat(43);
const digest = createHash("sha256").update(token).digest("hex");
let user: { id: string; email: string; passwordHash: string | null };
let entry: { userId: string; email: string; digest: string; expiresAt: Date } | null;

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv("AUTH_URL", "https://events.example.com");
  user = { id: "u1", email: "Ada@example.com", passwordHash: await hashPassword("old") };
  entry = { userId: user.id, email: user.email, digest, expiresAt: new Date(Date.now() + 60_000) };
  db.user.findMany.mockImplementation(async () => [user]);
  db.user.findUnique.mockImplementation(async () => user);
  db.passwordResetToken.findUnique.mockImplementation(async ({ where }) => entry?.digest === where.digest ? entry : null);
  db.passwordResetToken.upsert.mockImplementation(async ({ create }) => { entry = create; return entry; });
  db.passwordResetToken.deleteMany.mockImplementation(async () => { const count = entry ? 1 : 0; entry = null; return { count }; });
  db.user.update.mockImplementation(async ({ data }) => { Object.assign(user, data); return user; });
  // Rollback double: failures must restore both token and password.
  db.$transaction.mockImplementation(async fn => {
    const previousEntry = entry && { ...entry };
    const previousUser = { ...user };
    try { return await fn(db); } catch (error) { entry = previousEntry; user = previousUser; throw error; }
  });
});

it("stores only a digest, binds the recipient and uses the configured origin with a fragment", async () => {
  await sendPasswordReset("ada@example.com");
  const mail = vi.mocked(sendMail).mock.calls[0][0];
  const raw = mail.text.match(/https:\/\/events.example.com\/reset-password#([\w-]{43})/)![1];
  expect(entry?.digest).toBe(createHash("sha256").update(raw).digest("hex"));
  expect(entry?.expiresAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
  expect(JSON.stringify(entry)).not.toContain(raw);
  expect(mail.html).toContain("Neues Passwort festlegen");
  expect(mail.to).toBe(user.email);
  expect(await verifyPassword("old", user.passwordHash)).toBe(true);
  expect(db.user.update).not.toHaveBeenCalled();
});

it("replaces older tokens and consumes the new token exactly once", async () => {
  await sendPasswordReset(user.email);
  const first = vi.mocked(sendMail).mock.calls[0][0].text.match(/reset-password#([\w-]{43})/)![1];
  await sendPasswordReset(user.email);
  const second = vi.mocked(sendMail).mock.calls[1][0].text.match(/reset-password#([\w-]{43})/)![1];
  expect(await consumePasswordReset(first, "new", "new")).toBe(false);
  expect(await verifyPassword("old", user.passwordHash)).toBe(true);
  expect(await consumePasswordReset(second, "new", "new")).toBe(true);
  expect(await verifyPassword("new", user.passwordHash)).toBe(true);
  expect(await verifyPassword("old", user.passwordHash)).toBe(false);
  expect(await consumePasswordReset(second, "again", "again")).toBe(false);
  expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: "Serializable" });
}, 30_000);

it.each(["invalid", "expired", "used", "email-changed", "oauth-only", "race"])("rejects %s without changing the old password", async scenario => {
  const old = user.passwordHash;
  if (scenario === "expired") entry!.expiresAt = new Date(0);
  if (scenario === "used") entry = null;
  if (scenario === "email-changed") user.email = "other@example.com";
  if (scenario === "oauth-only") user.passwordHash = null;
  if (scenario === "race") db.passwordResetToken.deleteMany.mockResolvedValue({ count: 0 });
  expect(await consumePasswordReset(scenario === "invalid" ? "bad" : token, "new", "new")).toBe(false);
  expect(db.user.update).not.toHaveBeenCalled();
  if (scenario !== "oauth-only") expect(user.passwordHash).toBe(old);
});

it.each([["", ""], ["new", "different"]])("rejects invalid password confirmation", async (password, confirm) => {
  expect(await consumePasswordReset(token, password, confirm)).toBe(false);
  expect(db.$transaction).not.toHaveBeenCalled();
});

it("rolls token consumption back if password storage fails", async () => {
  db.user.update.mockRejectedValue(new Error("storage failure"));
  await expect(consumePasswordReset(token, "new", "new")).rejects.toThrow("storage failure");
  expect(entry?.digest).toBe(digest);
  expect(await verifyPassword("old", user.passwordHash)).toBe(true);
});

it.each(["unknown", "oauth-only", "ambiguous", "wrong-id"])("does not send for %s accounts", async scenario => {
  if (scenario === "unknown") db.user.findMany.mockResolvedValue([]);
  if (scenario === "oauth-only") user.passwordHash = null;
  if (scenario === "ambiguous") db.user.findMany.mockResolvedValue([user, { ...user, id: "other" }]);
  await sendPasswordReset(user.email, scenario === "wrong-id" ? "other" : undefined);
  expect(sendMail).not.toHaveBeenCalled();
  expect(db.passwordResetToken.upsert).not.toHaveBeenCalled();
});

it("retries serialization conflicts", async () => {
  db.$transaction.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError("retry", { code: "P2034", clientVersion: "test" }));
  expect(await consumePasswordReset(token, "x", "x")).toBe(true);
  expect(db.$transaction).toHaveBeenCalledTimes(2);
});

it("rejects an untrusted production origin before issuing a token", async () => {
  vi.stubEnv("AUTH_URL", "http://attacker.example");
  await expect(sendPasswordReset(user.email)).rejects.toThrow("AUTH_URL");
  expect(db.passwordResetToken.upsert).not.toHaveBeenCalled();
});
