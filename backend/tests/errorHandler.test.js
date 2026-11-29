const errorHandler = require('../src/middleware/errorHandler');

describe('errorHandler', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('does not expose internal database error details in API responses', () => {
    const res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    };
    jest.spyOn(console, 'error').mockImplementation(() => {});

    const internalError = new Error('database connection string leaked');
    errorHandler(internalError, {}, res, jest.fn());

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Internal server error',
    });
    expect(console.error).toHaveBeenCalledWith('[Error]', 'Error', 'UNKNOWN');
    expect(console.error).not.toHaveBeenCalledWith('[Error]', internalError);
  });
});
