jest.mock('axios', () => ({
  post: jest.fn(),
}));

jest.mock('../src/config', () => ({
  resendApiKey: 'test-resend-key',
  emailFrom: 'TravelMate <no-reply@example.com>',
}));

const axios = require('axios');
const config = require('../src/config');
const {
  sendEmailVerificationCode,
  sendPasswordResetEmail,
} = require('../src/services/emailService');

describe('emailService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    config.resendApiKey = 'test-resend-key';
    config.emailFrom = 'TravelMate <no-reply@example.com>';
  });

  test('sends verification email using Resend over HTTPS', async () => {
    axios.post.mockResolvedValue({ data: { id: 'email-id' } });

    await sendEmailVerificationCode('person@example.com', '<Traveler>', '123456');

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        from: 'TravelMate <no-reply@example.com>',
        to: ['person@example.com'],
        subject: 'Verify your TravelMate email',
        text: expect.stringContaining('123456'),
        html: expect.stringContaining('&lt;Traveler&gt;'),
      }),
      expect.objectContaining({
        headers: {
          Authorization: 'Bearer test-resend-key',
          'Content-Type': 'application/json',
        },
        timeout: 10_000,
      })
    );
  });

  test('sends password reset messages through the same provider', async () => {
    axios.post.mockResolvedValue({ data: { id: 'email-id' } });

    await sendPasswordResetEmail('person@example.com', 'https://example.com/reset?token=abc');

    expect(axios.post).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        to: ['person@example.com'],
        subject: 'Reset your TravelMate password',
      }),
      expect.any(Object)
    );
  });

  test('maps provider failures to safe error codes without exposing provider messages', async () => {
    axios.post.mockRejectedValue({
      response: { status: 401, data: { message: 'secret provider detail' } },
    });

    await expect(sendEmailVerificationCode('person@example.com', 'Traveler', '123456'))
      .rejects.toMatchObject({
        code: 'RESEND_HTTP_401',
        message: 'Email provider request failed',
      });
  });

  test('fails explicitly when provider configuration is missing', async () => {
    config.resendApiKey = undefined;

    await expect(sendEmailVerificationCode('person@example.com', 'Traveler', '123456'))
      .rejects.toMatchObject({
        code: 'EMAIL_PROVIDER_CONFIG_MISSING',
        message: 'Email API configuration is missing',
      });
    expect(axios.post).not.toHaveBeenCalled();
  });
});
