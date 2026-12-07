import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import { sendMail } from "@/lib/mail";
import { passwordResetMail } from "@/lib/mail/templates/password-reset";
import { accountOrigin } from "./verification";
import { hashPassword } from "./password";
import { resetPasswordSchema } from "./validation";

const digest = (token: string) => createHash("sha256").update(token).digest("hex");

async function transaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await getPrisma().$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (attempt === 2 || !(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2034", "P2002"].includes(error.code)) throw error;
    }
  }
}

/** Same issuance path for public requests and authorized admin requests. */
export async function sendPasswordReset(email: string, userId?: string) {
  const origin = accountOrigin();
  const token = randomBytes(32).toString("base64url");
  const recipient = await transaction(async tx => {
    const users = await tx.user.findMany({ where: { email: { equals: email, mode: "insensitive" } }, take: 2 });
    const user = users.length === 1 ? users[0] : null;
    // Never add a password to an OAuth-only account, or change verification/roles.
    if (!user?.passwordHash || (userId && user.id !== userId)) return null;
    await tx.passwordResetToken.upsert({
      where: { userId: user.id },
      create: { userId: user.id, email: user.email, digest: digest(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
      update: { email: user.email, digest: digest(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
    });
    return user.email;
  });
  if (!recipient) return false;
  await sendMail({ to: recipient, ...passwordResetMail(`${origin}/reset-password#${token}`) });
  return true;
}

export async function consumePasswordReset(token: string, password: string, confirmPassword: string): Promise<boolean> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token) || !resetPasswordSchema.safeParse({ password, confirmPassword }).success) return false;
  const tokenDigest = digest(token);
  const passwordHash = await hashPassword(password);
  return transaction(async tx => {
    const entry = await tx.passwordResetToken.findUnique({ where: { digest: tokenDigest } });
    if (!entry || entry.expiresAt <= new Date() || !timingSafeEqual(Buffer.from(entry.digest, "hex"), Buffer.from(tokenDigest, "hex"))) return false;
    const user = await tx.user.findUnique({ where: { id: entry.userId } });
    if (!user?.passwordHash || user.email !== entry.email) return false;
    const consumed = await tx.passwordResetToken.deleteMany({ where: { userId: entry.userId, digest: tokenDigest, expiresAt: { gt: new Date() } } });
    if (consumed.count !== 1) return false;
    await tx.user.update({ where: { id: user.id }, data: { passwordHash } });
    return true;
  });
}
