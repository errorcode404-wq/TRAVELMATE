const axios = require('axios');
const config = require('../config');

const RESEND_EMAILS_URL = 'https://api.resend.com/emails';
const EMAIL_REQUEST_TIMEOUT_MS = 10_000;

const safeProviderError = (error) => {
  if (error.response?.status) return `RESEND_HTTP_${error.response.status}`;
  if (['ECONNABORTED', 'ETIMEDOUT'].includes(error.code)) return 'RESEND_TIMEOUT';
  if (['ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'ENOTFOUND'].includes(error.code)) {
    return 'RESEND_CONNECTION_FAILED';
  }
  return 'RESEND_REQUEST_FAILED';
};

const sendEmail = async ({ to, subject, text, html }) => {
  if (!config.resendApiKey || !config.emailFrom) {
    const error = new Error('Email API configuration is missing');
    error.code = 'EMAIL_PROVIDER_CONFIG_MISSING';
    throw error;
  }

  try {
    await axios.post(
      RESEND_EMAILS_URL,
      {
        from: config.emailFrom,
        to: [to],
        subject,
        text,
        html,
      },
      {
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        timeout: EMAIL_REQUEST_TIMEOUT_MS,
      }
    );
  } catch (error) {
    const safeError = new Error('Email provider request failed');
    safeError.code = safeProviderError(error);
    throw safeError;
  }
};

const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[character]));

const sendEmailVerificationCode = async (email, name, code) => {
  const safeName = escapeHtml(name);
  const text = `Hello ${name},\n\nYour TravelMate verification code is ${code}. It expires in 5 minutes. If you did not create this account, you can ignore this email.`;

  await sendEmail({
    to: email,
    subject: 'Verify your TravelMate email',
    text,
    html: `<p>Hello ${safeName},</p><p>Your TravelMate verification code is <strong>${code}</strong>.</p><p>This code expires in 5 minutes. If you did not create this account, you can ignore this email.</p>`,
  });
};

const sendPasswordResetEmail = async (email, resetUrl) => {
  await sendEmail({
    to: email,
    subject: 'Reset your TravelMate password',
    text: `Use this link within one hour to reset your TravelMate password: ${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Use this link within one hour to reset your TravelMate password:</p><p><a href="${resetUrl}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
  });
};

module.exports = { sendEmailVerificationCode, sendPasswordResetEmail };
