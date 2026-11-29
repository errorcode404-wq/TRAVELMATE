require('dotenv').config();

const nodeEnv = process.env.NODE_ENV || 'development';

const config = {
  port: parseInt(process.env.PORT) || 5000,
  nodeEnv,
  databaseUrl: process.env.DATABASE_URL,
  jwtSecret: process.env.JWT_SECRET || 'dev_secret_change_in_production_min_32_chars',
  emailVerificationSecret: process.env.EMAIL_VERIFICATION_SECRET
    || process.env.JWT_SECRET
    || 'dev_secret_change_in_production_min_32_chars',
  cookieSecret: process.env.COOKIE_SECRET || 'dev_cookie_secret',
  geminiApiKey: process.env.GEMINI_API_KEY,
  geminiModel: process.env.GEMINI_MODEL || 'gemini-3.5-flash',
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  resendApiKey: process.env.RESEND_API_KEY,
  emailFrom: process.env.EMAIL_FROM,
  openweatherApiKey: process.env.OPENWEATHER_API_KEY,
  unsplashAccessKey: process.env.UNSPLASH_ACCESS_KEY,
  frontendUrl: process.env.FRONTEND_URL || 'http://localhost:5173',
  isProduction: process.env.NODE_ENV === 'production',
};

if (config.isProduction && !process.env.JWT_SECRET) {
  throw new Error('JWT_SECRET is required in production');
}
if (config.isProduction && config.jwtSecret.length < 32) {
  throw new Error('JWT_SECRET must be at least 32 characters in production');
}

if (config.isProduction && !process.env.COOKIE_SECRET) {
  throw new Error('COOKIE_SECRET is required in production');
}

if (config.isProduction && config.emailVerificationSecret.length < 32) {
  throw new Error('EMAIL_VERIFICATION_SECRET must be at least 32 characters in production');
}

if (config.nodeEnv !== 'test') {
  const missingEmailSettings = [
    ['RESEND_API_KEY', config.resendApiKey],
    ['EMAIL_FROM', config.emailFrom],
  ].filter(([, value]) => !value).map(([name]) => name);

  if (missingEmailSettings.length > 0 && config.isProduction) {
    throw new Error(`Missing required email configuration: ${missingEmailSettings.join(', ')}`);
  }
  if (missingEmailSettings.length > 0) {
    console.warn(
      `[Email Delivery] Resend API configuration is incomplete; email sending is unavailable until set: ${missingEmailSettings.join(', ')}`
    );
  }
}

module.exports = config;
