/**
 * Review invitations count as advertising. They are limited to paid bookings made
 * through the public form. The form does not announce them (product decision), so the
 * existing-customer exception of § 7 Abs. 3 UWG is not fully met.
 * Keep in sync with the candidate query in invitations.ts.
 */
export function mayInviteToReview(booking: {
  termsAcceptedAt: Date | null; price: { payableAmountMinor: number; voucherAmountMinor: number } | null;
}) {
  return !!booking.termsAcceptedAt && !!booking.price && booking.price.payableAmountMinor + booking.price.voucherAmountMinor > 0;
}
