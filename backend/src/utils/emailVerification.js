const crypto = require('crypto');
const config = require('../config');

const generateVerificationCode = () =>
  String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');

const hashVerificationCode = (userId, code) =>
  crypto
    .createHmac('sha256', config.emailVerificationSecret)
    .update(`${userId}:${code}`)
    .digest('hex');

const generateRegistrationToken = () => crypto.randomBytes(32).toString('hex');

const hashRegistrationToken = (token) =>
  crypto
    .createHmac('sha256', config.emailVerificationSecret)
    .update(`registration:${token}`)
    .digest('hex');

const verifyCodeHash = (storedHash, candidateHash) => {
  const stored = Buffer.from(storedHash || '', 'hex');
  const candidate = Buffer.from(candidateHash, 'hex');
  const safeStored = stored.length === candidate.length ? stored : Buffer.alloc(candidate.length);
  const matches = crypto.timingSafeEqual(safeStored, candidate);
  return Boolean(storedHash) && stored.length === candidate.length && matches;
};

module.exports = {
  generateVerificationCode,
  hashVerificationCode,
  verifyCodeHash,
  generateRegistrationToken,
  hashRegistrationToken,
};
