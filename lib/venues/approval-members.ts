import "server-only";
import type { Prisma } from "@prisma/client";

/** Only linked accounts with a verified email participate in venue approval. */
export const eligibleVenueApprovalMember = {
  userId: { not: null },
  user: { is: { emailVerified: { not: null } } },
} satisfies Prisma.VenueStaffWhereInput;

/** A contact can receive requests before registering or verifying an account. */
export const contactableVenueApprovalMember = {
  OR: [
    { user: { is: { email: { not: "" } } } },
    { email: { not: "" } },
  ],
} satisfies Prisma.VenueStaffWhereInput;

export function venueApprovalEmail(member: { email: string | null; user: { email: string } | null }) {
  return (member.user?.email.trim() || member.email?.trim() || "").toLowerCase();
}
