const { prisma } = require('../config/database');

const CLEANUP_INTERVAL_MS = 30 * 1000;
let cleanupTimer;
let cleanupInProgress = false;

const cleanupExpiredVerifications = async () => {
  if (cleanupInProgress) return;
  cleanupInProgress = true;

  try {
    const now = new Date();
    await Promise.all([
      prisma.user.deleteMany({
        where: {
          emailVerified: false,
          verificationExpiresAt: { lte: now },
        },
      }),
      prisma.pendingRegistration.deleteMany({
        where: {
          verifiedAt: null,
          verificationExpiresAt: { lte: now },
        },
      }),
      prisma.pendingRegistration.deleteMany({
        where: {
          verifiedAt: { not: null },
          registrationTokenExpiresAt: { lte: now },
        },
      }),
    ]);
  } finally {
    cleanupInProgress = false;
  }
};

const startVerificationCleanup = () => {
  if (cleanupTimer) return cleanupTimer;

  const runCleanup = async () => {
    try {
      await cleanupExpiredVerifications();
    } catch {
      console.error('[Email Verification] Expired-account cleanup failed');
    }
  };

  void runCleanup();
  cleanupTimer = setInterval(runCleanup, CLEANUP_INTERVAL_MS);
  cleanupTimer.unref?.();
  return cleanupTimer;
};

const stopVerificationCleanup = () => {
  if (cleanupTimer) clearInterval(cleanupTimer);
  cleanupTimer = undefined;
};

module.exports = {
  cleanupExpiredVerifications,
  startVerificationCleanup,
  stopVerificationCleanup,
};
