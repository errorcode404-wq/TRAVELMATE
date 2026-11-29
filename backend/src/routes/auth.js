const express = require('express');
const router = express.Router();
const {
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
} = require('../controllers/authController');
const { authenticateToken } = require('../middleware/auth');
const {
  validate,
  registerSchema,
  completeRegistrationSchema,
  loginSchema,
  googleLoginSchema,
  emailVerificationSchema,
  resendVerificationSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  updateProfileSchema,
} = require('../validators/authValidator');
const {
  authLimiter,
  signupLimiter,
  verificationLimiter,
  resendVerificationLimiter,
} = require('../middleware/rateLimiter');

router.post('/register', authLimiter, signupLimiter, validate(registerSchema), register);
router.post(
  '/complete-registration',
  authLimiter,
  validate(completeRegistrationSchema),
  completeRegistration
);
router.post('/login', authLimiter, validate(loginSchema), login);
router.post('/google', authLimiter, validate(googleLoginSchema), googleLogin);
router.post(
  '/verify-email',
  authLimiter,
  verificationLimiter,
  validate(emailVerificationSchema),
  verifyEmail
);
router.post(
  '/resend-verification',
  authLimiter,
  resendVerificationLimiter,
  validate(resendVerificationSchema),
  resendVerificationCode
);
router.post('/logout', authenticateToken, logout);
router.get('/me', authenticateToken, getMe);
router.post('/forgot-password', authLimiter, validate(forgotPasswordSchema), forgotPassword);
router.post('/reset-password', authLimiter, validate(resetPasswordSchema), resetPassword);
router.put('/profile', authenticateToken, validate(updateProfileSchema), updateProfile);
router.put('/change-password', authenticateToken, changePassword);

module.exports = router;
