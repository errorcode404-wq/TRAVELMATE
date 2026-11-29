CREATE TABLE "PendingRegistration" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "verificationCodeHash" TEXT,
    "verificationExpiresAt" TIMESTAMP(3),
    "verificationAttempts" INTEGER NOT NULL DEFAULT 0,
    "verificationLastSentAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "registrationTokenHash" TEXT,
    "registrationTokenExpiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PendingRegistration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PendingRegistration_email_key"
ON "PendingRegistration"("email");

CREATE UNIQUE INDEX "PendingRegistration_registrationTokenHash_key"
ON "PendingRegistration"("registrationTokenHash");

CREATE INDEX "PendingRegistration_verifiedAt_verificationExpiresAt_idx"
ON "PendingRegistration"("verifiedAt", "verificationExpiresAt");

CREATE INDEX "PendingRegistration_verifiedAt_registrationTokenExpiresAt_idx"
ON "PendingRegistration"("verifiedAt", "registrationTokenExpiresAt");
