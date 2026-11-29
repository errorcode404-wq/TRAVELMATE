process.env.GOOGLE_CLIENT_ID = 'test-google-client';

jest.mock('google-auth-library', () => ({
  OAuth2Client: jest.fn().mockImplementation(() => ({
    verifyIdToken: jest.fn(),
  })),
}));

jest.mock('../src/config/database', () => ({
  prisma: {
    user: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    passwordResetToken: {
      findUnique: jest.fn(),
      deleteMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(),
  },
}));

jest.mock('bcryptjs', () => ({
  hash: jest.fn().mockResolvedValue('hashed-password'),
  compare: jest.fn(),
}));

jest.mock('../src/utils/jwt', () => ({
  generateAccessToken: jest.fn(() => 'app-token'),
  generatePasswordResetToken: jest.fn(() => 'single-use-token'),
  hashPasswordResetToken: jest.fn((token) => `hashed:${token}`),
}));

jest.mock('../src/services/emailService', () => ({
  sendEmailVerificationCode: jest.fn(),
  sendPasswordResetEmail: jest.fn(),
}));

jest.mock('../src/utils/emailVerification', () => ({
  generateVerificationCode: jest.fn(() => '123456'),
  hashVerificationCode: jest.fn((userId, code) => `hashed:${userId}:${code}`),
  verifyCodeHash: jest.fn((stored, candidate) => stored === candidate),
}));

const { OAuth2Client } = require('google-auth-library');
const { prisma } = require('../src/config/database');
const {
  sendEmailVerificationCode,
  sendPasswordResetEmail,
} = require('../src/services/emailService');
const {
  googleLogin,
  register,
  verifyEmail,
  resendVerificationCode,
  forgotPassword,
  resetPassword,
} = require('../src/controllers/authController');

const makeResponse = () => ({
  status: jest.fn().mockReturnThis(),
  json: jest.fn().mockReturnThis(),
  cookie: jest.fn(),
});

describe('authController', () => {
  const googleClient = OAuth2Client.mock.results[0].value;

  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('registers a pending account and sends its code without creating a session', async () => {
    prisma.user.deleteMany.mockResolvedValue({ count: 0 });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(({ data }) => Promise.resolve({
      id: data.id,
      name: data.name,
      email: data.email,
      emailVerified: false,
      createdAt: new Date(),
    }));
    sendEmailVerificationCode.mockResolvedValue();
    const res = makeResponse();

    await register(
      { body: { name: 'New Traveler', email: 'New@example.com', password: 'StrongPass123' } },
      res,
      jest.fn()
    );

    const savedUser = prisma.user.create.mock.calls[0][0].data;
    expect(savedUser).toEqual(expect.objectContaining({
      email: 'new@example.com',
      emailVerified: false,
      verificationCodeHash: `hashed:${savedUser.id}:123456`,
      verificationAttempts: 0,
    }));
    expect(prisma.user.deleteMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        email: 'new@example.com',
        emailVerified: false,
        verificationExpiresAt: { lte: expect.any(Date) },
      }),
    }));
    expect(sendEmailVerificationCode).toHaveBeenCalledWith(
      'new@example.com',
      'New Traveler',
      '123456'
    );
    expect(res.cookie).not.toHaveBeenCalled();
    const responseBody = res.json.mock.calls[0][0];
    expect(responseBody.data.expiresAt).toBeTruthy();
    expect(Date.parse(responseBody.data.expiresAt) - Date.parse(responseBody.data.serverNow))
      .toBe(5 * 60 * 1000);
    expect(JSON.stringify(responseBody)).not.toContain('123456');
  });

  test('does not disclose whether a duplicate signup email is verified', async () => {
    prisma.user.deleteMany.mockResolvedValue({ count: 0 });
    prisma.user.findUnique.mockResolvedValue({
      id: 'existing-user',
      email: 'existing@example.com',
      emailVerified: true,
    });
    const res = makeResponse();

    await register(
      { body: { name: 'Existing User', email: 'existing@example.com', password: 'StrongPass123' } },
      res,
      jest.fn()
    );

    expect(res.status).toHaveBeenCalledWith(409);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      message: 'Unable to register using those details. Please sign in if you already have an account.',
    }));
    expect(sendEmailVerificationCode).not.toHaveBeenCalled();
  });

  test('removes a pending registration when its verification email cannot be delivered', async () => {
    prisma.user.deleteMany.mockResolvedValue({ count: 0 });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockImplementation(({ data }) => Promise.resolve({
      id: data.id,
      name: data.name,
      email: data.email,
      emailVerified: false,
    }));
    sendEmailVerificationCode.mockRejectedValue(new Error('SMTP credentials must not be returned'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = makeResponse();

    await register(
      { body: { name: 'New Traveler', email: 'new@example.com', password: 'StrongPass123' } },
      res,
      jest.fn()
    );

    expect(prisma.user.deleteMany).toHaveBeenLastCalledWith({
      where: { id: expect.any(String), emailVerified: false },
    });
    expect(res.status).toHaveBeenCalledWith(503);
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain('SMTP credentials');
    expect(res.cookie).not.toHaveBeenCalled();
  });

  test('atomically verifies a valid code and creates the signed-in session', async () => {
    const expiresAt = new Date(Date.now() + 60_000);
    prisma.user.findUnique
      .mockResolvedValueOnce({
        id: 'user-123',
        email: 'user@example.com',
        name: 'Traveler',
        emailVerified: false,
        isActive: true,
        verificationCodeHash: 'hashed:user-123:123456',
        verificationExpiresAt: expiresAt,
        verificationAttempts: 0,
      })
      .mockResolvedValueOnce({
        id: 'user-123',
        email: 'user@example.com',
        name: 'Traveler',
        preferredCurrency: 'USD',
        createdAt: new Date(),
      });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    const res = makeResponse();

    await verifyEmail(
      { body: { email: 'user@example.com', code: '123456' } },
      res,
      jest.fn()
    );

    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        emailVerified: true,
        verificationCodeHash: null,
        verificationExpiresAt: null,
      }),
    }));
    expect(res.cookie).toHaveBeenCalledWith('token', 'app-token', expect.any(Object));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  test('rejects expired verification codes without consuming or changing the record', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-123',
      email: 'user@example.com',
      emailVerified: false,
      isActive: true,
      verificationCodeHash: 'hashed:user-123:123456',
      verificationExpiresAt: new Date(Date.now() - 1),
      verificationAttempts: 0,
    });
    const res = makeResponse();

    await verifyEmail(
      { body: { email: 'user@example.com', code: '123456' } },
      res,
      jest.fn()
    );

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
  });

  test('invalid codes increment attempts and invalidate the code at the attempt limit', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-123',
      email: 'user@example.com',
      emailVerified: false,
      isActive: true,
      verificationCodeHash: 'stored-hash',
      verificationExpiresAt: new Date(Date.now() + 60_000),
      verificationAttempts: 4,
    });
    prisma.user.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 1 });
    const res = makeResponse();

    await verifyEmail(
      { body: { email: 'user@example.com', code: '000000' } },
      res,
      jest.fn()
    );

    expect(prisma.user.updateMany).toHaveBeenNthCalledWith(1, expect.objectContaining({
      where: expect.objectContaining({
        verificationAttempts: { lt: 5 },
      }),
      data: { verificationAttempts: { increment: 1 } },
    }));
    expect(prisma.user.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        verificationAttempts: { gte: 5 },
        verificationCodeHash: 'stored-hash',
      }),
      data: { verificationCodeHash: null },
    }));
    expect(res.status).toHaveBeenCalledWith(400);
  });

  test('keeps resend cooldown enforced by the stored send timestamp', async () => {
    const now = new Date();
    const lastSentAt = new Date(now.getTime() - 10_000);
    const expiresAt = new Date(now.getTime() + 290_000);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-123',
      email: 'user@example.com',
      name: 'Traveler',
      emailVerified: false,
      isActive: true,
      verificationCodeHash: 'old-hash',
      verificationExpiresAt: expiresAt,
      verificationLastSentAt: lastSentAt,
    });
    const res = makeResponse();

    await resendVerificationCode({ body: { email: 'user@example.com' } }, res, jest.fn());

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(sendEmailVerificationCode).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      data: expect.objectContaining({ expiresAt: expiresAt.toISOString() }),
    }));
  });

  test('resends an expired code with a new five-minute server expiry', async () => {
    const lastSentAt = new Date(Date.now() - 70_000);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-123',
      email: 'user@example.com',
      name: 'Traveler',
      emailVerified: false,
      isActive: true,
      verificationCodeHash: 'old-hash',
      verificationExpiresAt: new Date(Date.now() - 1),
      verificationLastSentAt: lastSentAt,
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    sendEmailVerificationCode.mockResolvedValue();
    const res = makeResponse();

    await resendVerificationCode({ body: { email: 'user@example.com' } }, res, jest.fn());

    const responseBody = res.json.mock.calls[0][0];
    expect(sendEmailVerificationCode).toHaveBeenCalledWith(
      'user@example.com',
      'Traveler',
      '123456'
    );
    expect(Date.parse(responseBody.data.expiresAt) - Date.parse(responseBody.data.serverNow))
      .toBe(5 * 60 * 1000);
    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ verificationAttempts: 0 }),
    }));
  });

  test('restores the previous code state when a resend cannot be delivered', async () => {
    const previousExpiry = new Date(Date.now() - 1);
    const previousSentAt = new Date(Date.now() - 70_000);
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-123',
      email: 'user@example.com',
      name: 'Traveler',
      emailVerified: false,
      isActive: true,
      verificationCodeHash: 'old-hash',
      verificationExpiresAt: previousExpiry,
      verificationAttempts: 2,
      verificationLastSentAt: previousSentAt,
    });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    sendEmailVerificationCode.mockRejectedValue(new Error('SMTP failure'));
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = makeResponse();

    await resendVerificationCode({ body: { email: 'user@example.com' } }, res, jest.fn());

    expect(prisma.user.updateMany).toHaveBeenNthCalledWith(2, expect.objectContaining({
      where: expect.objectContaining({
        verificationCodeHash: 'hashed:user-123:123456',
      }),
      data: {
        verificationCodeHash: 'old-hash',
        verificationExpiresAt: previousExpiry,
        verificationAttempts: 2,
        verificationLastSentAt: previousSentAt,
      },
    }));
    expect(res.status).toHaveBeenCalledWith(503);
  });

  test('creates a verified, passwordless account from a verified Google identity', async () => {
    const profile = {
      sub: 'google-user-123',
      email: 'new@example.com',
      email_verified: true,
      name: 'New Traveler',
      picture: 'https://example.com/avatar.png',
    };
    const user = {
      id: 'user-123',
      name: profile.name,
      email: profile.email,
      googleId: profile.sub,
      emailVerified: true,
      isActive: true,
    };
    googleClient.verifyIdToken.mockResolvedValue({ getPayload: () => profile });
    prisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    prisma.user.create.mockResolvedValue(user);
    const res = makeResponse();

    await googleLogin({ body: { credential: 'google-id-token' } }, res, jest.fn());

    expect(googleClient.verifyIdToken).toHaveBeenCalledWith({
      idToken: 'google-id-token',
      audience: 'test-google-client',
    });
    expect(prisma.user.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        email: profile.email,
        name: profile.name,
        avatarUrl: profile.picture,
        googleId: profile.sub,
        emailVerified: true,
        passwordHash: null,
      }),
    });
    expect(res.cookie).toHaveBeenCalledWith('token', 'app-token', expect.any(Object));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  test('rejects Google identities without verified email', async () => {
    googleClient.verifyIdToken.mockResolvedValue({
      getPayload: () => ({ sub: 'google-user-123', email: 'user@example.com', email_verified: false }),
    });
    const res = makeResponse();

    await googleLogin({ body: { credential: 'google-id-token' } }, res, jest.fn());

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(403);
  });

  test('links a verified Google identity to an existing account with the same email', async () => {
    const profile = {
      sub: 'google-user-456',
      email: 'existing@example.com',
      email_verified: true,
      name: 'Updated Name',
    };
    const existing = {
      id: 'existing-user',
      email: profile.email,
      name: 'Original Name',
      isActive: true,
      googleId: null,
    };
    googleClient.verifyIdToken.mockResolvedValue({ getPayload: () => profile });
    prisma.user.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce(existing);
    prisma.user.update.mockResolvedValue({
      ...existing,
      name: profile.name,
      googleId: profile.sub,
      emailVerified: true,
    });
    const res = makeResponse();

    await googleLogin({ body: { credential: 'google-id-token' } }, res, jest.fn());

    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: existing.id },
      data: expect.objectContaining({
        googleId: profile.sub,
        emailVerified: true,
        email: profile.email,
      }),
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });

  test('sends a reset link while storing only its hash', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-123',
      email: 'user@example.com',
      isActive: true,
    });
    prisma.passwordResetToken.deleteMany.mockResolvedValue({ count: 0 });
    prisma.passwordResetToken.create.mockResolvedValue({});
    sendPasswordResetEmail.mockResolvedValue();
    const res = makeResponse();

    await forgotPassword({ body: { email: 'user@example.com' } }, res, jest.fn());

    expect(prisma.passwordResetToken.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'user-123',
        token: 'hashed:single-use-token',
      }),
    });
    expect(sendPasswordResetEmail).toHaveBeenCalledWith(
      'user@example.com',
      expect.stringContaining('single-use-token')
    );
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      message: 'If an account exists with that email, a password reset link will be sent',
    }));
  });

  test('returns the same reset response when the email is not registered', async () => {
    prisma.user.findUnique.mockResolvedValue(null);
    const res = makeResponse();

    await forgotPassword({ body: { email: 'unknown@example.com' } }, res, jest.fn());

    expect(sendPasswordResetEmail).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      message: 'If an account exists with that email, a password reset link will be sent',
    }));
  });

  test('claims an unused reset token before updating the password', async () => {
    prisma.passwordResetToken.findUnique.mockResolvedValue({
      id: 'reset-record',
      userId: 'user-123',
      isUsed: false,
      expiresAt: new Date(Date.now() + 60_000),
    });
    const transaction = {
      passwordResetToken: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      user: { update: jest.fn().mockResolvedValue({}) },
    };
    prisma.$transaction.mockImplementation((callback) => callback(transaction));
    const res = makeResponse();

    await resetPassword(
      { body: { token: 'single-use-token', password: 'StrongPass123' } },
      res,
      jest.fn()
    );

    expect(prisma.passwordResetToken.findUnique).toHaveBeenCalledWith({
      where: { token: 'hashed:single-use-token' },
      include: { user: true },
    });
    expect(transaction.passwordResetToken.updateMany).toHaveBeenCalledWith({
      where: expect.objectContaining({ id: 'reset-record', isUsed: false }),
      data: { isUsed: true },
    });
    expect(transaction.user.update).toHaveBeenCalledWith({
      where: { id: 'user-123' },
      data: { passwordHash: 'hashed-password' },
    });
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true }));
  });
});
