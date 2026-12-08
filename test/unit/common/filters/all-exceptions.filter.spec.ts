import {
  ConflictException,
  Logger,
  NotFoundException,
  type ArgumentsHost,
} from '@nestjs/common';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AllExceptionsFilter,
  hideTokens,
} from '../../../../src/common/filters/all-exceptions.filter.js';

function respond(exception: unknown) {
  const json = vi.fn();
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status: () => ({ json }) }),
      getRequest: () => ({
        url: '/api/x',
        originalUrl: '/api/x',
        method: 'POST',
      }),
    }),
  } as unknown as ArgumentsHost;
  new AllExceptionsFilter({ emit: vi.fn() } as never).catch(exception, host);
  return json.mock.calls[0][0];
}

describe('AllExceptionsFilter', () => {
  beforeAll(() => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });

  it('passes the fields of an error with a code through', () => {
    const body = respond(
      new ConflictException({
        code: 'PHONE_EXISTS',
        message: 'Taken.',
        existing: { id: 'c-1' },
      }),
    );
    expect(body).toMatchObject({
      statusCode: 409,
      message: 'Taken.',
      code: 'PHONE_EXISTS',
      existing: { id: 'c-1' },
      success: false,
    });
  });

  it('cannot overwrite the envelope with an extra field', () => {
    const body = respond(
      new ConflictException({ code: 'X', message: 'm', success: true }),
    );
    // Extra fields come first, so the envelope's own keys win.
    expect(body.success).toBe(false);
  });

  it('sends only the message for an error without a code', () => {
    const body = respond(
      new NotFoundException({ message: 'Nope.', internal: 'secret' }),
    );
    expect(body).not.toHaveProperty('internal');
    expect(body.message).toBe('Nope.');
  });
});

describe('hideTokens', () => {
  it('keeps tokens out of the log', () => {
    expect(hideTokens('/webhooks/couriers/redx?token=abc')).toBe(
      '/webhooks/couriers/redx?token=***',
    );
    expect(hideTokens('/x?page=1&token=a%20b&limit=2')).toBe(
      '/x?page=1&token=***&limit=2',
    );
  });
});
