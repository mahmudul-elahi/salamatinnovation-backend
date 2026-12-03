import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import {
  PoliciesService,
  titleFromKey,
} from '../../../../src/modules/policies/policies.service.js';

const now = new Date('2026-12-03T00:00:00Z');
const policy = (branchId: string, key: string, body: string) => ({
  id: `${branchId || 'shared'}-${key}`,
  branchId,
  key,
  title: titleFromKey(key),
  body,
  updatedBy: null,
  createdAt: now,
  updatedAt: now,
});

describe('PoliciesService', () => {
  let prisma: Record<string, any>;
  let audit: { record: ReturnType<typeof vi.fn> };
  let service: PoliciesService;
  const tekzo = { id: 'b-tekzo', slug: 'tekzo', name: 'Tekzo' };

  beforeEach(() => {
    prisma = {
      branch: {
        findFirst: vi.fn().mockResolvedValue(tekzo),
        findUnique: vi.fn().mockResolvedValue({ ...tekzo, type: 'ONLINE' }),
      },
      policyText: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            policy('', 'return-policy', 'Shared returns'),
            policy('', 'warranty-policy', 'Shared warranty'),
            policy('b-tekzo', 'return-policy', 'Tekzo returns'),
          ]),
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn(async ({ data }) =>
          policy(data.branchId, data.key, data.body),
        ),
        update: vi.fn(),
      },
      $transaction: vi.fn(async (fn) => fn(prisma)),
    };
    audit = { record: vi.fn() };
    service = new PoliciesService(prisma as never, audit as never);
  });

  it('names a text after its key', () => {
    expect(titleFromKey('return-policy')).toBe('Return Policy');
  });

  it("shows a store's own text instead of the shared one", async () => {
    const shown = await service.published('tekzo');
    expect(
      shown.map((p) => [p.key, p.body, p.storefront?.slug ?? null]),
    ).toEqual([
      ['return-policy', 'Tekzo returns', 'tekzo'],
      ['warranty-policy', 'Shared warranty', null],
    ]);
  });

  it('serves only active online stores', async () => {
    prisma.branch.findFirst.mockResolvedValue(null);
    await expect(service.published('gul-01')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('refuses bad keys and branches that are not online stores', async () => {
    await expect(
      service.upsert('Return Policy', { body: 'x' }, 'admin'),
    ).rejects.toBeInstanceOf(BadRequestException);

    prisma.branch.findUnique.mockResolvedValue({ ...tekzo, type: 'STORE' });
    await expect(
      service.upsert(
        'return-policy',
        { body: 'x', storefrontId: 'b' },
        'admin',
      ),
    ).rejects.toThrow(/online stores/);
  });

  it('creates a text with a title from its key and audits it', async () => {
    const saved = await service.upsert(
      'privacy-policy',
      { body: '<p>Hi</p>', storefrontId: 'b-tekzo' },
      'admin',
    );
    expect(prisma.policyText.create.mock.calls[0][0].data).toMatchObject({
      branchId: 'b-tekzo',
      key: 'privacy-policy',
      title: 'Privacy Policy',
    });
    expect(saved.storefront).toEqual(tekzo);
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      entityType: 'PolicyText',
      entityLabel: 'tekzo: privacy-policy',
      action: 'CREATED',
    });
  });
});
