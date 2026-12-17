import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { accountOrigin } from "@/lib/auth/verification";

const payloadSchema = z.object({ purpose: z.enum(["MARKETING", "REVIEW_INVITATION"]), email: z.email().max(254) }).strict();
export type EmailPurpose = z.infer<typeof payloadSchema>["purpose"];

function signature(value: string) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) throw new Error("AUTH_SECRET is required");
  return createHmac("sha256", secret).update(`email-unsubscribe:v1:${value}`).digest("base64url");
}

export function createUnsubscribeToken(purpose: EmailPurpose, email: string) {
  const payload = payloadSchema.parse({ purpose, email: email.trim().toLowerCase() });
  const value = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${value}.${signature(value)}`;
}

export function readUnsubscribeToken(token: unknown) {
  if (typeof token !== "string" || token.length > 1000) return null;
  const match = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return null;
  try {
    if (!timingSafeEqual(Buffer.from(match[2]), Buffer.from(signature(match[1])))) return null;
    return payloadSchema.parse(JSON.parse(Buffer.from(match[1], "base64url").toString("utf8")));
  } catch { return null; }
}

/** Works without login and does not expire. The token stays in the fragment, out of logs and Referer. */
export function unsubscribeLink(purpose: EmailPurpose, email: string) {
  return `${accountOrigin()}/email/unsubscribe#${createUnsubscribeToken(purpose, email)}`;
}
