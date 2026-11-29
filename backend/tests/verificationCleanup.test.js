jest.mock('../src/config/database', () => ({
  prisma: {
    user: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    pendingRegistration: {
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
  },
}));

const { prisma } = require('../src/config/database');
const { cleanupExpiredVerifications } = require('../src/services/verificationCleanup');

describe('verification cleanup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('deletes only unverified accounts whose verification expiry has passed', async () => {
    await cleanupExpiredVerifications();

    expect(prisma.user.deleteMany).toHaveBeenCalledWith({
      where: {
        emailVerified: false,
        verificationExpiresAt: { lte: expect.any(Date) },
      },
    });
    expect(prisma.pendingRegistration.deleteMany).toHaveBeenNthCalledWith(1, {
      where: {
        verifiedAt: null,
        verificationExpiresAt: { lte: expect.any(Date) },
      },
    });
    expect(prisma.pendingRegistration.deleteMany).toHaveBeenNthCalledWith(2, {
      where: {
        verifiedAt: { not: null },
        registrationTokenExpiresAt: { lte: expect.any(Date) },
      },
    });
  });
});
