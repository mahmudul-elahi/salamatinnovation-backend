import { type Mock, vi } from 'vitest';
import { EmailTemplateRegistry } from '../../src/modules/email-templates/email-template.registry.js';
import { EmailTemplatesService } from '../../src/modules/email-templates/email-templates.service.js';

/**
 * A real EmailTemplatesService with no saved versions (every email uses its
 * default) and fixed company settings, for unit specs of senders.
 */
export function emailTemplates(
  saved: Record<string, { subject: string; body: string }> = {},
): EmailTemplatesService {
  return new EmailTemplatesService(
    {
      emailTemplate: {
        findUnique: vi.fn(async ({ where }: { where: { key: string } }) =>
          saved[where.key] ? { key: where.key, ...saved[where.key] } : null,
        ),
      },
    } as never,
    new EmailTemplateRegistry(),
    {
      get: async () => ({
        companyName: 'Salamat Innovation',
        primaryColor: '#2b8768',
        companyEmail: 'info@example.com',
        companyPhone: null,
      }),
    } as never,
    { record: vi.fn() } as never,
    { get: () => 'https://pos.example.com' } as never,
  );
}

/** RealtimeService that sends nothing; the calls can be checked. */
export interface FakeRealtime {
  toUsers: Mock;
  toBranch: Mock;
  disconnectSessions: Mock;
  disconnectUsers: Mock;
}

export function fakeRealtime(): FakeRealtime {
  return {
    toUsers: vi.fn(),
    toBranch: vi.fn(),
    disconnectSessions: vi.fn(),
    disconnectUsers: vi.fn(),
  };
}
