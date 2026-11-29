const crypto = require('crypto');
const {
  generateVerificationCode,
  hashVerificationCode,
  verifyCodeHash,
  generateRegistrationToken,
  hashRegistrationToken,
} = require('../src/utils/emailVerification');

describe('email verification code helpers', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('generates a zero-padded six-digit code with crypto.randomInt', () => {
    const randomInt = jest.spyOn(crypto, 'randomInt').mockReturnValue(42);

    expect(generateVerificationCode()).toBe('000042');
    expect(randomInt).toHaveBeenCalledWith(0, 1_000_000);
  });

  test('binds the HMAC to the account and compares hashes safely', () => {
    const firstUserHash = hashVerificationCode('user-1', '123456');
    const otherUserHash = hashVerificationCode('user-2', '123456');

    expect(firstUserHash).not.toBe('123456');
    expect(firstUserHash).not.toBe(otherUserHash);
    expect(verifyCodeHash(firstUserHash, hashVerificationCode('user-1', '123456'))).toBe(true);
    expect(verifyCodeHash(firstUserHash, hashVerificationCode('user-1', '654321'))).toBe(false);
    expect(verifyCodeHash(null, hashVerificationCode('user-1', '123456'))).toBe(false);
  });

  test('generates an opaque registration token and stores only its HMAC', () => {
    const token = generateRegistrationToken();
    const tokenHash = hashRegistrationToken(token);

    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(tokenHash).not.toBe(token);
    expect(hashRegistrationToken(token)).toBe(tokenHash);
    expect(hashRegistrationToken(`${token}x`)).not.toBe(tokenHash);
  });
});
