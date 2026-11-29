const nodemailer = require('nodemailer');
const config = require('../config');

const createTransporter = () => {
  if (!config.smtpHost || !config.smtpUser || !config.smtpPassword || !config.smtpFrom) {
    throw new Error('SMTP email settings must be configured');
  }

  const secure = config.smtpSecure || config.smtpPort === 465;
  return nodemailer.createTransport({
    host: config.smtpHost,
    port: config.smtpPort,
    secure,
    requireTLS: !secure,
    auth: {
      user: config.smtpUser,
      pass: config.smtpPassword,
    },
  });
};

const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}[character]));

const sendEmailVerificationCode = async (email, name, code) => {
  const transporter = createTransporter();
  const safeName = escapeHtml(name);
  const text = `Hello ${name},\n\nYour TravelMate verification code is ${code}. It expires in 5 minutes. If you did not create this account, you can ignore this email.`;

  await transporter.sendMail({
    from: config.smtpFrom,
    to: email,
    subject: 'Verify your TravelMate email',
    text,
    html: `<p>Hello ${safeName},</p><p>Your TravelMate verification code is <strong>${code}</strong>.</p><p>This code expires in 5 minutes. If you did not create this account, you can ignore this email.</p>`,
  });
};

const sendPasswordResetEmail = async (email, resetUrl) => {
  const transporter = createTransporter();

  await transporter.sendMail({
    from: config.smtpFrom,
    to: email,
    subject: 'Reset your TravelMate password',
    text: `Use this link within one hour to reset your TravelMate password: ${resetUrl}\n\nIf you did not request this, you can ignore this email.`,
    html: `<p>Use this link within one hour to reset your TravelMate password:</p><p><a href="${resetUrl}">Reset password</a></p><p>If you did not request this, you can ignore this email.</p>`,
  });
};

module.exports = { sendEmailVerificationCode, sendPasswordResetEmail };
