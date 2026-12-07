import { describe, expect, it } from 'vitest';
import { eventTime } from '../../../../src/modules/accounting/contact-accounts.timeline.js';

describe('eventTime', () => {
  const date = new Date('2026-12-08T00:00:00.000Z');

  it('is the moment recorded when that is the same business day', () => {
    // 01:00 on the 8th in Dhaka.
    const recorded = new Date('2026-12-07T19:00:00.000Z');
    expect(eventTime(date, recorded, 'Asia/Dhaka')).toBe(recorded);
  });

  it('is noon of its own day when recorded later', () => {
    const recorded = new Date('2026-12-08T19:00:00.000Z');
    expect(eventTime(date, recorded, 'Asia/Dhaka').toISOString()).toBe(
      '2026-12-08T06:00:00.000Z',
    );
  });
});
