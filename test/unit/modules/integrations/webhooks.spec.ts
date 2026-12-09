import { AuditAction } from '@prisma/client';
import {
  AUDIT_WEBHOOK_EVENTS,
  WEBHOOK_EVENT_NAMES,
} from '../../../../src/modules/integrations/webhook-events.js';
import {
  newWebhookSecret,
  signWebhook,
  verifyWebhookSignature,
} from '../../../../src/modules/integrations/webhook-signature.js';

describe('webhook signature', () => {
  const secret = newWebhookSecret();
  const body = JSON.stringify({ id: '1', event: 'order.created', data: {} });
  const now = 1_800_000_000;

  it('verifies with the same secret and body', () => {
    const header = signWebhook(secret, now, body);
    expect(header).toMatch(/^t=1800000000,v1=[0-9a-f]{64}$/);
    expect(verifyWebhookSignature(secret, header, body, now)).toBe(true);
  });

  it('refuses another secret, a changed body or a bad header', () => {
    const header = signWebhook(secret, now, body);
    expect(verifyWebhookSignature(newWebhookSecret(), header, body, now)).toBe(
      false,
    );
    expect(verifyWebhookSignature(secret, header, `${body} `, now)).toBe(false);
    expect(verifyWebhookSignature(secret, 'v1=abc', body, now)).toBe(false);
    expect(verifyWebhookSignature(secret, '', body, now)).toBe(false);
  });

  it('refuses an old or future-dated signature', () => {
    const header = signWebhook(secret, now, body);
    expect(verifyWebhookSignature(secret, header, body, now + 301)).toBe(false);
    expect(verifyWebhookSignature(secret, header, body, now - 301)).toBe(false);
    expect(verifyWebhookSignature(secret, header, body, now + 299)).toBe(true);
  });

  it('makes a different secret each time', () => {
    expect(newWebhookSecret()).toMatch(/^whsec_[\w-]{43}$/);
    expect(newWebhookSecret()).not.toBe(newWebhookSecret());
  });
});

describe('webhook events', () => {
  it('maps audited changes only to events in the catalog', () => {
    for (const actions of Object.values(AUDIT_WEBHOOK_EVENTS)) {
      for (const [action, event] of Object.entries(actions ?? {})) {
        expect(Object.values(AuditAction)).toContain(action);
        expect(WEBHOOK_EVENT_NAMES).toContain(event);
      }
    }
  });

  it('has unique, dotted names', () => {
    expect(new Set(WEBHOOK_EVENT_NAMES).size).toBe(WEBHOOK_EVENT_NAMES.length);
    for (const name of WEBHOOK_EVENT_NAMES) {
      expect(name).toMatch(/^[a-z_]+\.[a-z_]+$/);
    }
  });
});
