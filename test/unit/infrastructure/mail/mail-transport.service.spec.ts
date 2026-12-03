import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMail = vi.fn();
const createTransport = vi.fn(() => ({ sendMail, close: vi.fn() }));
vi.mock('nodemailer', () => ({ default: { createTransport } }));

const { MailTransportService } =
  await import('../../../../src/infrastructure/mail/mail-transport.service.js');
const { EMAIL_SETTINGS } =
  await import('../../../../src/modules/settings/definitions/email.settings.js');

const MAIL = { subject: 'Hi', text: 'Hello', html: '<p>Hello</p>' };

function build(env: Record<string, unknown>, email: Record<string, unknown>) {
  const config = { get: (key: string) => env[key] };
  const settings = {
    get: vi.fn(async (group: { name: string }) =>
      group.name === 'email'
        ? { ...EMAIL_SETTINGS.schema.parse({}), ...email }
        : { companyName: 'Salamat' },
    ),
  };
  return new MailTransportService(config as never, settings as never);
}

describe('MailTransportService', () => {
  beforeEach(() => {
    sendMail.mockReset();
    createTransport.mockClear();
  });

  it('uses the SMTP server in the email settings first', async () => {
    const transport = build(
      { NODE_ENV: 'production', SMTP_HOST: 'env.example.com', SMTP_PORT: 587 },
      {
        smtpHost: 'smtp.example.com',
        smtpPort: 465,
        encryption: 'ssl',
        smtpUsername: 'shop',
        smtpPassword: 'secret',
        fromEmail: 'shop@example.com',
      },
    );
    expect(await transport.route()).toBe('settings');
    expect(await transport.send('a@b.com', MAIL)).toBe('settings');
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'smtp.example.com',
        port: 465,
        secure: true,
        auth: { user: 'shop', pass: 'secret' },
      }),
    );
    expect(sendMail.mock.calls[0][0].from).toBe('"Salamat" <shop@example.com>');
  });

  it('falls back to the environment, then to the console outside production', async () => {
    const env = build(
      {
        NODE_ENV: 'production',
        SMTP_HOST: 'env.example.com',
        SMTP_PORT: 587,
        SMTP_FROM: 'noreply@example.com',
      },
      {},
    );
    expect(await env.route()).toBe('environment');
    await env.send('a@b.com', MAIL);
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: 'env.example.com' }),
    );

    const dev = build({ NODE_ENV: 'development', SMTP_PORT: 587 }, {});
    expect(await dev.route()).toBe('console');
    expect(await dev.send('a@b.com', MAIL)).toBe('console');
  });

  it('refuses to send in production with no server anywhere', async () => {
    const none = build({ NODE_ENV: 'production', SMTP_PORT: 587 }, {});
    expect(await none.route()).toBe('none');
    await expect(none.send('a@b.com', MAIL)).rejects.toThrow(/not set up/);
  });

  it('reuses the connection until the settings change', async () => {
    const transport = build(
      { NODE_ENV: 'production', SMTP_PORT: 587 },
      { smtpHost: 'smtp.example.com', fromEmail: 'shop@example.com' },
    );
    await transport.send('a@b.com', MAIL);
    await transport.send('c@d.com', MAIL);
    expect(createTransport).toHaveBeenCalledTimes(1);
  });
});
