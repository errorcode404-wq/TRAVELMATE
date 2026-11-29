ALTER TABLE "User"
ADD COLUMN "verificationCodeHash" TEXT,
ADD COLUMN "verificationExpiresAt" TIMESTAMP(3),
ADD COLUMN "verificationAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "verificationLastSentAt" TIMESTAMP(3);

CREATE INDEX "User_emailVerified_verificationExpiresAt_idx"
ON "User"("emailVerified", "verificationExpiresAt");
