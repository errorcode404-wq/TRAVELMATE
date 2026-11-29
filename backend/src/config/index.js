require('dotenv').config();

const nodeEnv = process.env.NODE_ENV || 'development';
const smtpPortValue = process.env.SMTP_PORT;
const smtpPort = smtpPortValue ? Number(smtpPortValue) : 587;
const smtpSecureValue = process.env.SMTP_SECURE;

if (smtpPortValue && (!Number.isInteger(smtpPort) || smtpPort < 1 || smtpPort > 65535)) {
  throw new Error('SMTP_PORT must be an integer between 1 and 65535');
}
if (smtpSecureValue && !['true', 'false'].includes(smtpSecureValue.toLowerCase())) {
  throw new Error('SMTP_SECURE must be either true or false');
}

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
  smtpHost: process.env.SMTP_HOST,
  smtpPort,
  smtpSecure: smtpSecureValue?.toLowerCase() === 'true',
  smtpUser: process.env.SMTP_USER,
  smtpPassword: process.env.SMTP_PASS || process.env.SMTP_PASSWORD,
  smtpFrom: process.env.EMAIL_FROM || process.env.SMTP_FROM,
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
  const missingSmtpSettings = [
    ['SMTP_HOST', config.smtpHost],
    ['SMTP_USER', config.smtpUser],
    ['SMTP_PASS (or SMTP_PASSWORD)', config.smtpPassword],
    ['EMAIL_FROM (or SMTP_FROM)', config.smtpFrom],
  ].filter(([, value]) => !value).map(([name]) => name);

  if (missingSmtpSettings.length > 0 && config.isProduction) {
    throw new Error(`Missing required email configuration: ${missingSmtpSettings.join(', ')}`);
  }
  if (missingSmtpSettings.length > 0 && config.nodeEnv !== 'test') {
    console.warn(
      `[Email Verification] SMTP configuration is incomplete; email signup is unavailable until set: ${missingSmtpSettings.join(', ')}`
    );
  }
}

module.exports = config;
