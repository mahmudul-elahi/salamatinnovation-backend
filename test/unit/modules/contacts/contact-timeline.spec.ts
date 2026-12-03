import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  buildTimeline,
  ContactTimelineRegistry,
  type TimelineEvent,
  visibleSources,
} from '../../../../src/modules/contacts/contact-timeline.js';
import type { AuthenticatedUser } from '../../../../src/common/types/authenticated-user.js';

const d = (value: string) => new Prisma.Decimal(value);
const at = (day: number) => new Date(Date.UTC(2026, 10, day));

const sales: TimelineEvent[] = [
  {
    id: 's1',
    at: at(1),
    type: 'sales.sale',
    title: 'Sale',
    amount: d('1000'),
    effect: 'billed',
    dueChange: d('1000'),
  },
  {
    id: 's2',
    at: at(5),
    type: 'sales.sale',
    title: 'Sale',
    amount: d('500'),
    effect: 'billed',
    dueChange: d('500'),
  },
];
const payments: TimelineEvent[] = [
  {
    id: 'p1',
    at: at(3),
    type: 'payments.received',
    title: 'Payment',
    amount: d('1200'),
    effect: 'paid',
    dueChange: d('-1200'),
  },
  {
    id: 'r1',
    at: at(6),
    type: 'returns.return',
    title: 'Return',
    amount: d('100'),
    effect: 'returned',
    dueChange: d('-100'),
  },
];

describe('buildTimeline', () => {
  it('merges sources newest first with the balance after each event', () => {
    const { items, summary } = buildTimeline(
      [
        { source: 'sales', events: sales },
        { source: 'payments', events: payments },
      ],
      { limit: 100 },
    );
    expect(items.map((i) => [i.id, i.dueAfter])).toEqual([
      ['r1', '200.0000'],
      ['s2', '300.0000'],
      ['p1', '-200.0000'],
      ['s1', '1000.0000'],
    ]);
    expect(summary).toEqual({
      billed: '1500.0000',
      paid: '1200.0000',
      returned: '100.0000',
      refunded: '0.0000',
      due: '200.0000',
    });
    expect(items[0]).toMatchObject({ source: 'payments', amount: '100.0000' });
  });

  it('counts earlier events in the balance but lists and totals only from `from`', () => {
    const { items, summary } = buildTimeline(
      [
        { source: 'sales', events: sales },
        { source: 'payments', events: payments },
      ],
      { from: at(4), limit: 100 },
    );
    expect(items.map((i) => i.id)).toEqual(['r1', 's2']);
    expect(items[1].dueAfter).toBe('300.0000');
    expect(summary.billed).toBe('500.0000');
    expect(summary.paid).toBe('0.0000');
    expect(summary.due).toBe('200.0000');
  });

  it('keeps the newest `limit` items', () => {
    const { items } = buildTimeline([{ source: 'sales', events: sales }], {
      limit: 1,
    });
    expect(items.map((i) => i.id)).toEqual(['s2']);
  });

  it('treats events without money as not changing the balance', () => {
    const { items, summary } = buildTimeline(
      [
        {
          source: 'contact',
          events: [
            { id: 'c', at: at(1), type: 'contact.created', title: 'Added' },
          ],
        },
      ],
      { limit: 10 },
    );
    expect(items[0]).toMatchObject({
      amount: null,
      dueChange: null,
      dueAfter: '0.0000',
    });
    expect(summary.due).toBe('0.0000');
  });
});

describe('visibleSources', () => {
  const registry = new ContactTimelineRegistry();
  const events = async () => [];
  registry.register({ type: 'contact', description: 'Profile', events });
  registry.register({
    type: 'sales',
    description: 'Sales',
    permission: 'employees:read',
    events,
  });

  const user = (permissions: string[]) =>
    ({ isSuperAdmin: false, permissions }) as unknown as AuthenticatedUser;

  it('leaves out sources needing a permission the user lacks', () => {
    expect(visibleSources(registry, user([])).map((s) => s.type)).toEqual([
      'contact',
    ]);
    expect(
      visibleSources(registry, user(['employees:read'])).map((s) => s.type),
    ).toEqual(['contact', 'sales']);
  });

  it('keeps only the asked types', () => {
    expect(
      visibleSources(registry, user(['employees:read']), ['sales']).map(
        (s) => s.type,
      ),
    ).toEqual(['sales']);
  });

  it('refuses a source registered twice', () => {
    expect(() =>
      registry.register({ type: 'contact', description: 'Again', events }),
    ).toThrow(/twice/);
  });
});
