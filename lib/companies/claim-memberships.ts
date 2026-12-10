import "server-only";
import { Prisma } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import { withAuditContext } from "@/lib/audit/context";

// Called inside the verification transaction, or a serializable login retry.
export async function claimVerifiedAssignments(tx: Prisma.TransactionClient, userId: string) {
  return withAuditContext({ actorType: "SYSTEM", source: "auth.claim-verified-assignments" }, async () => {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true, email: true, emailVerified: true } });
  if (!user?.emailVerified) return;
  const email = { equals: user.email.trim().toLowerCase(), mode: "insensitive" as const };
  const identities = await tx.user.findMany({ where: { email }, select: { id: true }, take: 2 });
  if (identities.length !== 1 || identities[0].id !== user.id) return;
  // Tickets belong to their booking and inherit its account ownership.
  // Claim guest bookings across all events/statuses without replacing an existing owner.
  await tx.booking.updateMany({ where: { customerEmail: email, userId: null }, data: { userId } });
  await tx.companyMembership.updateMany({
    where: { email, userId: null, status: { in: ["ACTIVE", "INVITED"] }, company: { memberships: { none: { userId } } } },
    data: { userId, status: "ACTIVE" },
  });
  await tx.venueStaff.updateMany({ where: { email, userId: null, venue: { staff: { none: { userId } } } }, data: { userId } });
  await tx.eventStaff.updateMany({ where: { email, userId: null, event: { staff: { none: { userId } } } }, data: { userId } });
  const profiles = await tx.trainer.findMany({ where: { email }, select: { id: true, companyId: true, userId: true } });
  const counts = new Map<string, number>();
  for (const profile of profiles) counts.set(profile.companyId, (counts.get(profile.companyId) ?? 0) + 1);
  const ids = profiles.filter((profile) => profile.userId === null && counts.get(profile.companyId) === 1).map((profile) => profile.id);
  if (ids.length) await tx.trainer.updateMany({ where: { id: { in: ids }, email, userId: null }, data: { userId } });
  });
}

/**
 * Cheap read-only check (a superset of what claimVerifiedAssignments may claim).
 * Runs on every session check: without it each page view opened a serializable
 * transaction whose audited updateMany calls lock and snapshot all audited
 * tables, even when nothing changed.
 */
async function hasClaimableAssignments(email: string) {
  const match = { equals: email.trim().toLowerCase(), mode: "insensitive" as const };
  const db = getPrisma();
  const found = await Promise.all([
    db.booking.findFirst({ where: { customerEmail: match, userId: null }, select: { id: true } }),
    db.companyMembership.findFirst({ where: { email: match, userId: null, status: { in: ["ACTIVE", "INVITED"] } }, select: { id: true } }),
    db.venueStaff.findFirst({ where: { email: match, userId: null }, select: { id: true } }),
    db.eventStaff.findFirst({ where: { email: match, userId: null }, select: { id: true } }),
    db.trainer.findFirst({ where: { email: match, userId: null }, select: { id: true } }),
  ]);
  return found.some(Boolean);
}

export async function claimMemberships(user: { id: string; email: string; emailVerified: Date | null }) {
  if (!user.emailVerified) return;
  if (!await hasClaimableAssignments(user.email)) return;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await getPrisma().$transaction((tx) => claimVerifiedAssignments(tx, user.id), { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
      return;
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || !["P2002", "P2034"].includes(error.code) || attempt === 2) throw error;
    }
  }
}
