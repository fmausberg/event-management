import { beforeEach, expect, it, vi } from "vitest";
import { requestPasswordReset } from "@/app/(auth)/forgot-password/actions";
import { resetPassword } from "@/app/(auth)/reset-password/actions";
import { sendUserPasswordReset } from "@/app/admin/users/actions";
import { consumeAuthAttempt } from "@/lib/auth/rate-limit";

const { db, auth, send, consume, jobs } = vi.hoisted(() => ({
  db: { user: { findUnique: vi.fn(), count: vi.fn() }, authRateLimit: { deleteMany: vi.fn(), upsert: vi.fn() } },
  auth: vi.fn(), send: vi.fn(), consume: vi.fn(), jobs: [] as (() => Promise<void>)[],
}));
vi.mock("server-only", () => ({}));
vi.mock("@/auth", () => ({ auth }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => db }));
vi.mock("@/lib/auth/password-reset", () => ({ sendPasswordReset: send, consumePasswordReset: consume }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: (fn: () => Promise<void>) => jobs.push(fn) }));

function form(values: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}
beforeEach(() => {
  vi.resetAllMocks(); jobs.length = 0;
  auth.mockResolvedValue({ user: { id: "admin" } });
  send.mockResolvedValue(true);
  db.user.findUnique.mockImplementation(async ({ where }) => where.id === "admin" ? { id: "admin", role: "ADMIN" } : { email: "target@example.com", passwordHash: "hash" });
  db.authRateLimit.upsert.mockResolvedValue({ attempts: 1 });
});

it("returns the same response before account lookup and delivery for every valid email", async () => {
  const known = await requestPasswordReset({}, form({ email: " ADA@example.com " }));
  const unknown = await requestPasswordReset({}, form({ email: "unknown@example.com" }));
  expect(known).toEqual(unknown);
  expect(send).not.toHaveBeenCalled();
  expect(db.user.findUnique).not.toHaveBeenCalled();
  await jobs[0](); await jobs[1]();
  expect(send).toHaveBeenCalledWith("ada@example.com");
  expect(send).toHaveBeenCalledWith("unknown@example.com");
});

it("keeps rate-limit responses neutral and does not send", async () => {
  db.authRateLimit.upsert.mockResolvedValue({ attempts: 101 });
  const limited = await requestPasswordReset({}, form({ email: "ada@example.com" }));
  await jobs[0]();
  expect(send).not.toHaveBeenCalled();
  db.authRateLimit.upsert.mockResolvedValue({ attempts: 1 });
  expect(await requestPasswordReset({}, form({ email: "ada@example.com" }))).toEqual(limited);
});

it.each([null, "USER", "COMPANY_ADMIN"])("denies admin dispatch for %s", async role => {
  if (!role) auth.mockResolvedValue(null);
  else db.user.findUnique.mockResolvedValue({ id: "admin", role });
  expect(await sendUserPasswordReset("target", {}, new FormData())).not.toHaveProperty("success");
  expect(send).not.toHaveBeenCalled();
  expect(db.authRateLimit.upsert).not.toHaveBeenCalled();
});

it("dispatches only to the selected persisted user and does not disclose secrets", async () => {
  const result = await sendUserPasswordReset("target", {}, form({ email: "attacker@example.com", token: "secret" }));
  expect(result.success).toBe(true);
  expect(send).toHaveBeenCalledWith("target@example.com", "target");
  expect(JSON.stringify(result)).not.toMatch(/secret|hash|target@example/);
});

it("limits admin actors and targets", async () => {
  db.authRateLimit.upsert.mockImplementation(async ({ where }) => ({ attempts: where.key.startsWith("password-reset-admin:") ? 6 : 1 }));
  expect(await sendUserPasswordReset("target", {}, new FormData())).not.toHaveProperty("success");
  expect(send).not.toHaveBeenCalled();
  db.authRateLimit.upsert.mockImplementation(async ({ where }) => ({ attempts: where.key.startsWith("password-reset:") ? 6 : 1 }));
  expect(await sendUserPasswordReset("target", {}, new FormData())).not.toHaveProperty("success");
  expect(send).not.toHaveBeenCalled();
});

it("does not dispatch admin requests for OAuth-only users", async () => {
  db.user.findUnique.mockResolvedValueOnce({ id: "admin", role: "ADMIN" }).mockResolvedValueOnce({ email: "target@example.com", passwordHash: null });
  expect(await sendUserPasswordReset("target", {}, new FormData())).not.toHaveProperty("success");
  expect(send).not.toHaveBeenCalled();
});

it("uses persistent hashed counters with a five-request limit", async () => {
  db.authRateLimit.upsert.mockResolvedValueOnce({ attempts: 5 }).mockResolvedValueOnce({ attempts: 6 });
  expect(await consumeAuthAttempt("ada@example.com", "password-reset")).toBe(true);
  expect(await consumeAuthAttempt("ada@example.com", "password-reset")).toBe(false);
  expect(db.authRateLimit.upsert.mock.calls[0][0].where.key).not.toContain("ada@example.com");
});

it("validates confirmation and limits token submissions before hashing", async () => {
  const data = form({ token: "a".repeat(43), password: "new", confirmPassword: "different" });
  expect((await resetPassword({}, data)).errors?.confirmPassword).toBeTruthy();
  expect(consume).not.toHaveBeenCalled();
  data.set("confirmPassword", "new");
  db.authRateLimit.upsert.mockResolvedValue({ attempts: 101 });
  expect((await resetPassword({}, data)).message).toContain("Zu viele");
  expect(consume).not.toHaveBeenCalled();
});

it("reports invalid links and success without returning passwords", async () => {
  const data = form({ token: "a".repeat(43), password: "new", confirmPassword: "new" });
  consume.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await resetPassword({}, data)).message).toContain("ungültig");
  expect(await resetPassword({}, data)).toMatchObject({ success: true });
});
