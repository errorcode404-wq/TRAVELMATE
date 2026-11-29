const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { OAuth2Client } = require('google-auth-library');
const { prisma } = require('../config/database');
const {
  generateAccessToken,
  generatePasswordResetToken,
  hashPasswordResetToken,
} = require('../utils/jwt');
const { successResponse, errorResponse } = require('../utils/response');
const {
  sendEmailVerificationCode,
  sendPasswordResetEmail,
} = require('../services/emailService');
const {
  generateVerificationCode,
  hashVerificationCode,
  verifyCodeHash,
  generateRegistrationToken,
  hashRegistrationToken,
} = require('../utils/emailVerification');
const config = require('../config');

const VERIFICATION_EXPIRY_MS = 5 * 60 * 1000;
const VERIFICATION_RESEND_COOLDOWN_MS = 60 * 1000;
const REGISTRATION_TOKEN_EXPIRY_MS = 10 * 60 * 1000;
const MAX_VERIFICATION_ATTEMPTS = 5;
const invalidVerificationMessage = 'Verification code is invalid or has expired';
const registrationConflictMessage =
  'Unable to register using those details. Please sign in if you already have an account.';
const resendVerificationMessage =
  'If this account is eligible, a verification code will be sent.';

const safeErrorCode = (error) => {
  const code = error?.code;
  if (
    code === 'EMAIL_PROVIDER_CONFIG_MISSING'
    || code === 'RESEND_TIMEOUT'
    || code === 'RESEND_CONNECTION_FAILED'
    || code === 'RESEND_REQUEST_FAILED'
    || /^RESEND_HTTP_\d{3}$/.test(code || '')
  ) {
    return code;
  }
  return 'UNCLASSIFIED_ERROR';
};

const googleClient = config.googleClientId ? new OAuth2Client(config.googleClientId) : null;
const passwordResetMessage =
  'If an account exists with that email, a password reset link will be sent';

const cookieOptions = {
  httpOnly: true,
  secure: config.isProduction,
  sameSite: config.isProduction ? 'none' : 'lax',
  maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
};

const register = async (req, res, next) => {
  try {
    const { name, email } = req.body;
    const normalizedEmail = email.toLowerCase();
    const now = new Date();

    await prisma.user.deleteMany({
      where: {
        email: normalizedEmail,
        emailVerified: false,
        verificationExpiresAt: { lte: now },
      },
    });
    await prisma.pendingRegistration.deleteMany({
      where: {
        email: normalizedEmail,
        verifiedAt: null,
        verificationExpiresAt: { lte: now },
      },
    });
    await prisma.pendingRegistration.deleteMany({
      where: {
        email: normalizedEmail,
        verifiedAt: { not: null },
        registrationTokenExpiresAt: { lte: now },
      },
    });

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      return errorResponse(res, registrationConflictMessage, 409);
    }

    let pending = await prisma.pendingRegistration.findUnique({
      where: { email: normalizedEmail },
    });
    if (pending?.verifiedAt) {
      return errorResponse(res, registrationConflictMessage, 409);
    }

    if (
      pending?.verificationExpiresAt
      && pending.verificationLastSentAt
      && now.getTime() < pending.verificationLastSentAt.getTime() + VERIFICATION_RESEND_COOLDOWN_MS
    ) {
      return successResponse(
        res,
        verificationResponseData(
          pending.verificationExpiresAt,
          now,
          new Date(pending.verificationLastSentAt.getTime() + VERIFICATION_RESEND_COOLDOWN_MS)
        ),
        'Verification code sent. Verify your email to finish creating your account.'
      );
    }

    const isResend = Boolean(pending);
    const id = pending?.id || crypto.randomUUID();
    const code = generateVerificationCode();
    const expiresAt = new Date(now.getTime() + VERIFICATION_EXPIRY_MS);
    const newCodeHash = hashVerificationCode(id, code);
    const resendAvailableAt = new Date(now.getTime() + VERIFICATION_RESEND_COOLDOWN_MS);
    const previousState = pending && {
      verificationCodeHash: pending.verificationCodeHash,
      verificationExpiresAt: pending.verificationExpiresAt,
      verificationAttempts: pending.verificationAttempts,
      verificationLastSentAt: pending.verificationLastSentAt,
      name: pending.name,
    };

    if (pending) {
      const claimed = await prisma.pendingRegistration.updateMany({
        where: {
          id,
          verifiedAt: null,
          verificationCodeHash: pending.verificationCodeHash,
          verificationExpiresAt: pending.verificationExpiresAt,
          verificationLastSentAt: pending.verificationLastSentAt,
        },
        data: {
          name,
          verificationCodeHash: newCodeHash,
          verificationExpiresAt: expiresAt,
          verificationAttempts: 0,
          verificationLastSentAt: now,
        },
      });
      if (claimed.count !== 1) {
        return errorResponse(res, registrationConflictMessage, 409);
      }
    } else {
      try {
        pending = await prisma.pendingRegistration.create({
          data: {
            id,
            name,
            email: normalizedEmail,
            verificationCodeHash: newCodeHash,
            verificationExpiresAt: expiresAt,
            verificationAttempts: 0,
            verificationLastSentAt: now,
          },
        });
      } catch (err) {
        if (err.code === 'P2002') {
          return errorResponse(res, registrationConflictMessage, 409);
        }
        throw err;
      }
    }

    try {
      await sendEmailVerificationCode(normalizedEmail, name, code);
    } catch (err) {
      if (isResend) {
        await prisma.pendingRegistration.updateMany({
          where: {
            id,
            verifiedAt: null,
            verificationCodeHash: newCodeHash,
          },
          data: previousState,
        });
      } else {
        await prisma.pendingRegistration.deleteMany({
          where: { id, verifiedAt: null },
        });
      }
      console.error(`[Email Verification] Signup email delivery failed (${safeErrorCode(err)})`);
      return errorResponse(res, 'We could not send a verification email. Please try again later.', 503);
    }

    return successResponse(
      res,
      verificationResponseData(expiresAt, now, resendAvailableAt),
      isResend
        ? 'If this account is eligible, a new verification code will be sent.'
        : 'Verification code sent. Verify your email to finish creating your account.',
      isResend ? 200 : 201
    );
  } catch (err) {
    next(err);
  }
};

const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    let user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });

    // Auto-provision demo user on-demand if database was not yet seeded
    if (!user && email.toLowerCase() === 'demo@travelmate.com' && password === 'Demo123!') {
      try {
        const passwordHash = await bcrypt.hash('Demo123!', 12);
        user = await prisma.user.create({
          data: {
            email: 'demo@travelmate.com',
            name: 'Alex Rivera',
            passwordHash,
            preferredCurrency: 'USD',
            travelPreferences: ['cultural', 'food', 'adventure'],
            notificationPrefs: { emailUpdates: true, tripReminders: true },
          },
        });
      } catch (createErr) {
        // If created concurrently or seed was running, re-query
        user = await prisma.user.findUnique({
          where: { email: email.toLowerCase() },
        });
      }
    }

    if (!user || !user.isActive) {
      return errorResponse(res, 'Invalid email or password', 401);
    }

    const isMatch = user.passwordHash && await bcrypt.compare(password, user.passwordHash);
    if (!isMatch) {
      return errorResponse(res, 'Invalid email or password', 401);
    }
    if (!user.emailVerified && user.verificationExpiresAt) {
      return errorResponse(res, 'Please verify your email before signing in', 403);
    }

    const token = generateAccessToken({ userId: user.id });
    res.cookie('token', token, cookieOptions);

    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      preferredCurrency: user.preferredCurrency,
      travelPreferences: user.travelPreferences,
      notificationPrefs: user.notificationPrefs,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
    };

    return successResponse(res, { user: safeUser, token }, 'Login successful');
  } catch (err) {
    next(err);
  }
};

const googleLogin = async (req, res, next) => {
  try {
    if (!googleClient) {
      return errorResponse(res, 'Google sign-in is not configured', 503);
    }

    let ticket;
    try {
      ticket = await googleClient.verifyIdToken({
        idToken: req.body.credential,
        audience: config.googleClientId,
      });
    } catch (err) {
      return errorResponse(res, 'Invalid Google credential', 401);
    }
    const profile = ticket.getPayload();
    if (!profile?.sub || !profile.email || profile.email_verified !== true) {
      return errorResponse(res, 'Google account must have a verified email address', 403);
    }

    const email = profile.email.toLowerCase();
    let user = await prisma.user.findUnique({ where: { googleId: profile.sub } });

    if (!user) {
      user = await prisma.user.findUnique({ where: { email } });
      if (user && !user.isActive) {
        return errorResponse(res, 'This account is unavailable', 401);
      }
      if (user?.googleId && user.googleId !== profile.sub) {
        return errorResponse(res, 'Unable to link this Google account', 409);
      }

      const profileData = {
        email,
        emailVerified: true,
        verificationCodeHash: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
        verificationLastSentAt: null,
        isActive: true,
        googleId: profile.sub,
        ...(profile.name ? { name: profile.name } : {}),
        ...(profile.picture ? { avatarUrl: profile.picture } : {}),
      };

      user = user
        ? await prisma.user.update({ where: { id: user.id }, data: profileData })
        : await prisma.user.create({
            data: {
              ...profileData,
              name: profile.name || email,
              passwordHash: null,
            },
          });
    } else {
      if (!user.isActive) {
        return errorResponse(res, 'This account is unavailable', 401);
      }
      user = await prisma.user.update({
        where: { id: user.id },
        data: {
          email,
          emailVerified: true,
          verificationCodeHash: null,
          verificationExpiresAt: null,
          verificationAttempts: 0,
          verificationLastSentAt: null,
          isActive: true,
          ...(profile.name ? { name: profile.name } : {}),
          ...(profile.picture ? { avatarUrl: profile.picture } : {}),
        },
      });
    }

    const token = generateAccessToken({ userId: user.id });
    res.cookie('token', token, cookieOptions);
    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      preferredCurrency: user.preferredCurrency,
      travelPreferences: user.travelPreferences,
      notificationPrefs: user.notificationPrefs,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
    };

    return successResponse(res, { user: safeUser, token }, 'Google sign-in successful');
  } catch (err) {
    next(err);
  }
};

const logout = async (req, res, next) => {
  try {
    res.clearCookie('token', { ...cookieOptions, maxAge: 0 });
    return successResponse(res, null, 'Logged out successfully');
  } catch (err) {
    next(err);
  }
};

const getMe = async (req, res, next) => {
  try {
    return successResponse(res, { user: req.user }, 'Current user retrieved');
  } catch (err) {
    next(err);
  }
};

const verificationResponseData = (expiresAt, serverNow, resendAvailableAt) => ({
  expiresAt: expiresAt.toISOString(),
  serverNow: serverNow.toISOString(),
  resendAvailableAt: resendAvailableAt.toISOString(),
});

const resendVerificationCode = async (req, res, next) => {
  try {
    const email = req.body.email.toLowerCase();
    const now = new Date();
    const pending = await prisma.pendingRegistration.findUnique({
      where: { email },
    });

    const genericExpiry = now;
    const genericResendAt = new Date(now.getTime() + VERIFICATION_RESEND_COOLDOWN_MS);
    if (
      !pending
      || pending.verifiedAt
      || !pending.verificationCodeHash
      || !pending.verificationExpiresAt
      || now.getTime() >= pending.verificationExpiresAt.getTime()
    ) {
      return successResponse(
        res,
        verificationResponseData(genericExpiry, now, genericResendAt),
        resendVerificationMessage
      );
    }

    const cooldownExpiresAt = pending.verificationLastSentAt
      ? new Date(pending.verificationLastSentAt.getTime() + VERIFICATION_RESEND_COOLDOWN_MS)
      : now;
    if (now < cooldownExpiresAt) {
      return successResponse(
        res,
        verificationResponseData(
          pending.verificationExpiresAt,
          now,
          cooldownExpiresAt
        ),
        resendVerificationMessage
      );
    }

    const code = generateVerificationCode();
    const expiresAt = new Date(now.getTime() + VERIFICATION_EXPIRY_MS);
    const newCodeHash = hashVerificationCode(pending.id, code);
    const claimed = await prisma.pendingRegistration.updateMany({
      where: {
        id: pending.id,
        verifiedAt: null,
        verificationCodeHash: pending.verificationCodeHash,
        verificationExpiresAt: pending.verificationExpiresAt,
        verificationLastSentAt: pending.verificationLastSentAt,
      },
      data: {
        verificationCodeHash: newCodeHash,
        verificationExpiresAt: expiresAt,
        verificationAttempts: 0,
        verificationLastSentAt: now,
      },
    });

    if (claimed.count !== 1) {
      return successResponse(
        res,
        verificationResponseData(genericExpiry, now, genericResendAt),
        resendVerificationMessage
      );
    }

    try {
      await sendEmailVerificationCode(email, pending.name, code);
    } catch (err) {
      await prisma.pendingRegistration.updateMany({
        where: {
          id: pending.id,
          verifiedAt: null,
          verificationCodeHash: newCodeHash,
        },
        data: {
          verificationCodeHash: pending.verificationCodeHash,
          verificationExpiresAt: pending.verificationExpiresAt,
          verificationAttempts: pending.verificationAttempts,
          verificationLastSentAt: pending.verificationLastSentAt,
        },
      });
      console.error(`[Email Verification] Resend email delivery failed (${safeErrorCode(err)})`);
      return errorResponse(res, 'We could not send a verification email. Please try again later.', 503);
    }

    return successResponse(
      res,
      verificationResponseData(
        expiresAt,
        now,
        new Date(now.getTime() + VERIFICATION_RESEND_COOLDOWN_MS)
      ),
      resendVerificationMessage
    );
  } catch (err) {
    next(err);
  }
};

const verifyEmail = async (req, res, next) => {
  try {
    const email = req.body.email.toLowerCase();
    const pending = await prisma.pendingRegistration.findUnique({
      where: { email },
    });
    const now = new Date();

    if (
      !pending
      || pending.verifiedAt
      || !pending.verificationCodeHash
      || !pending.verificationExpiresAt
      || now.getTime() >= pending.verificationExpiresAt.getTime()
      || pending.verificationAttempts >= MAX_VERIFICATION_ATTEMPTS
    ) {
      return errorResponse(res, invalidVerificationMessage, 400);
    }

    const candidateHash = hashVerificationCode(pending.id, req.body.code);
    if (!verifyCodeHash(pending.verificationCodeHash, candidateHash)) {
      const attemptAt = new Date();
      if (attemptAt.getTime() >= pending.verificationExpiresAt.getTime()) {
        return errorResponse(res, invalidVerificationMessage, 400);
      }

      const failedAttempt = await prisma.pendingRegistration.updateMany({
        where: {
          id: pending.id,
          verifiedAt: null,
          verificationCodeHash: pending.verificationCodeHash,
          verificationExpiresAt: { gt: attemptAt },
          verificationAttempts: { lt: MAX_VERIFICATION_ATTEMPTS },
        },
        data: {
          verificationAttempts: { increment: 1 },
        },
      });
      if (failedAttempt.count === 1) {
        await prisma.pendingRegistration.updateMany({
          where: {
            id: pending.id,
            verifiedAt: null,
            verificationCodeHash: pending.verificationCodeHash,
            verificationAttempts: { gte: MAX_VERIFICATION_ATTEMPTS },
          },
          data: { verificationCodeHash: null },
        });
      }
      return errorResponse(res, invalidVerificationMessage, 400);
    }

    const registrationToken = generateRegistrationToken();
    const registrationTokenHash = hashRegistrationToken(registrationToken);
    const verifiedAt = new Date();
    if (verifiedAt.getTime() >= pending.verificationExpiresAt.getTime()) {
      return errorResponse(res, invalidVerificationMessage, 400);
    }
    const registrationTokenExpiresAt = new Date(verifiedAt.getTime() + REGISTRATION_TOKEN_EXPIRY_MS);
    const verified = await prisma.pendingRegistration.updateMany({
      where: {
        id: pending.id,
        verifiedAt: null,
        verificationCodeHash: pending.verificationCodeHash,
        verificationExpiresAt: { gt: verifiedAt },
        verificationAttempts: { lt: MAX_VERIFICATION_ATTEMPTS },
      },
      data: {
        verificationCodeHash: null,
        verificationExpiresAt: null,
        verificationAttempts: 0,
        verificationLastSentAt: null,
        verifiedAt,
        registrationTokenHash,
        registrationTokenExpiresAt,
      },
    });

    if (verified.count !== 1) {
      return errorResponse(res, invalidVerificationMessage, 400);
    }

    return successResponse(
      res,
      {
        registrationToken,
        registrationTokenExpiresAt: registrationTokenExpiresAt.toISOString(),
        serverNow: verifiedAt.toISOString(),
      },
      'Email verified. Set a password to finish creating your account.'
    );
  } catch (err) {
    next(err);
  }
};

const completeRegistration = async (req, res, next) => {
  try {
    const { registrationToken, password } = req.body;
    const tokenHash = hashRegistrationToken(registrationToken);
    const pending = await prisma.pendingRegistration.findUnique({
      where: { registrationTokenHash: tokenHash },
    });
    const now = new Date();

    if (
      !pending
      || !pending.verifiedAt
      || !pending.registrationTokenExpiresAt
      || now.getTime() >= pending.registrationTokenExpiresAt.getTime()
    ) {
      return errorResponse(res, 'Email verification has expired. Please start signup again.', 400);
    }

    const passwordHash = await bcrypt.hash(password, 12);
    const user = await prisma.$transaction(async (transaction) => {
      const claimed = await transaction.pendingRegistration.updateMany({
        where: {
          id: pending.id,
          verifiedAt: { not: null },
          registrationTokenHash: tokenHash,
          registrationTokenExpiresAt: { gt: new Date() },
        },
        data: {
          registrationTokenHash: null,
          registrationTokenExpiresAt: null,
        },
      });
      if (claimed.count !== 1) return null;

      const createdUser = await transaction.user.create({
        data: {
          name: pending.name,
          email: pending.email,
          passwordHash,
          emailVerified: true,
        },
        select: {
          id: true,
          name: true,
          email: true,
          preferredCurrency: true,
          travelPreferences: true,
          notificationPrefs: true,
          avatarUrl: true,
          createdAt: true,
        },
      });
      await transaction.pendingRegistration.delete({ where: { id: pending.id } });
      return createdUser;
    });

    if (!user) {
      return errorResponse(res, 'Email verification has expired. Please start signup again.', 400);
    }

    const token = generateAccessToken({ userId: user.id });
    res.cookie('token', token, cookieOptions);
    return successResponse(res, { user, token }, 'Account created successfully', 201);
  } catch (err) {
    if (err.code === 'P2002') {
      return errorResponse(res, registrationConflictMessage, 409);
    }
    next(err);
  }
};

const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase() },
    });

    if (user?.isActive) {
      const token = generatePasswordResetToken();
      const tokenHash = hashPasswordResetToken(token);
      try {
        await prisma.passwordResetToken.deleteMany({ where: { userId: user.id } });
        await prisma.passwordResetToken.create({
          data: {
            userId: user.id,
            token: tokenHash,
            expiresAt: new Date(Date.now() + 60 * 60 * 1000), // 1 hour
          },
        });

        const resetUrl = new URL('/reset-password', config.frontendUrl);
        resetUrl.searchParams.set('token', token);
        await sendPasswordResetEmail(user.email, resetUrl.toString());
      } catch (err) {
        console.error(`[Password Reset] Request processing failed (${safeErrorCode(err)})`);
        try {
          await prisma.passwordResetToken.updateMany({
            where: { token: tokenHash, isUsed: false },
            data: { isUsed: true },
          });
        } catch {
          console.error('[Password Reset] Failed to invalidate undelivered token');
        }
      }
    }

    return successResponse(res, null, passwordResetMessage);
  } catch (err) {
    next(err);
  }
};

const resetPassword = async (req, res, next) => {
  try {
    const { token, password } = req.body;
    const record = await prisma.passwordResetToken.findUnique({
      where: { token: hashPasswordResetToken(token) },
      include: { user: true },
    });

    if (!record || record.isUsed || record.expiresAt < new Date()) {
      return errorResponse(res, 'Reset token is invalid or has expired', 400);
    }

    const passwordHash = await bcrypt.hash(password, 12);

    const didReset = await prisma.$transaction(async (transaction) => {
      const claimed = await transaction.passwordResetToken.updateMany({
        where: {
          id: record.id,
          isUsed: false,
          expiresAt: { gt: new Date() },
        },
        data: { isUsed: true },
      });
      if (claimed.count !== 1) return false;

      await transaction.user.update({
        where: { id: record.userId },
        data: { passwordHash },
      });
      return true;
    });

    if (!didReset) {
      return errorResponse(res, 'Reset token is invalid or has expired', 400);
    }

    return successResponse(res, null, 'Password successfully reset');
  } catch (err) {
    next(err);
  }
};

const updateProfile = async (req, res, next) => {
  try {
    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: req.body,
      select: {
        id: true,
        name: true,
        email: true,
        preferredCurrency: true,
        travelPreferences: true,
        notificationPrefs: true,
        avatarUrl: true,
        updatedAt: true,
      },
    });
    return successResponse(res, { user: updated }, 'Profile updated');
  } catch (err) {
    next(err);
  }
};

const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
    });

    if (!user?.passwordHash) {
      return errorResponse(res, 'Use the password reset flow to set a password for this account', 400);
    }

    const isMatch = await bcrypt.compare(currentPassword, user.passwordHash);
    if (!isMatch) {
      return errorResponse(res, 'Current password verification failed', 400);
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.user.update({
      where: { id: req.user.id },
      data: { passwordHash },
    });

    return successResponse(res, null, 'Password changed successfully');
  } catch (err) {
    next(err);
  }
};

module.exports = {
  register,
  login,
  googleLogin,
  logout,
  getMe,
  verifyEmail,
  resendVerificationCode,
  completeRegistration,
  forgotPassword,
  resetPassword,
  updateProfile,
  changePassword,
};
