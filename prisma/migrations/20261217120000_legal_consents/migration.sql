-- Acceptance of the terms; null for earlier, manual and imported bookings.
ALTER TABLE "Booking" ADD COLUMN "termsAcceptedAt" TIMESTAMP(3), ADD COLUMN "termsVersion" TEXT;

ALTER TYPE "MailOutboxKind" ADD VALUE 'MARKETING_CONFIRMATION';

CREATE TYPE "MarketingConsentStatus" AS ENUM ('PENDING', 'CONFIRMED', 'REVOKED');
CREATE TABLE "MarketingConsent" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" "MarketingConsentStatus" NOT NULL DEFAULT 'PENDING',
    "source" TEXT NOT NULL,
    "textVersion" TEXT NOT NULL,
    "consentText" TEXT NOT NULL,
    "confirmTokenHash" TEXT NOT NULL,
    "confirmExpiresAt" TIMESTAMP(3) NOT NULL,
    "confirmedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "MarketingConsent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MarketingConsent_confirmTokenHash_key" ON "MarketingConsent"("confirmTokenHash");
CREATE INDEX "MarketingConsent_email_status_idx" ON "MarketingConsent"("email", "status");
CREATE INDEX "MarketingConsent_status_confirmExpiresAt_idx" ON "MarketingConsent"("status", "confirmExpiresAt");

CREATE TYPE "EmailOptOutKind" AS ENUM ('REVIEW_INVITATION');
CREATE TABLE "EmailOptOut" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "kind" "EmailOptOutKind" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailOptOut_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "EmailOptOut_email_kind_key" ON "EmailOptOut"("email", "kind");
