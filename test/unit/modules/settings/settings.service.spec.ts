import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { SecretBox } from '../../../../src/infrastructure/crypto/secret-box.js';
import { defineSettingsGroup } from '../../../../src/modules/settings/definitions/settings-group.js';
import {
  SECRET_MASK,
  SettingsService,
} from '../../../../src/modules/settings/settings.service.js';

const GROUP = defineSettingsGroup({
  name: 'test',
  schema: z.object({
    enabled: z.boolean().default(false),
    limit: z.number().int().min(1).default(10),
    password: z.string().nullable().default(null),
    logo: z.string().nullable().default(null),
  }),
  secretKeys: ['password'],
  images: { logo: { maxEdge: 100, description: 'Logo' } },
});

interface Row {
  scope: string;
  branchId: string;
  group: string;
  key: string;
  value: unknown;
  isSecret: boolean;
}

describe('SettingsService', () => {
  let rows: Row[];
  let prisma: Record<string, any>;
  let audit: { record: ReturnType<typeof vi.fn> };
  let secrets: SecretBox;
  let service: SettingsService;

  beforeEach(() => {
    rows = [];
    const matches = (where: Partial<Row>) => (row: Row) =>
      Object.entries(where).every(
        ([key, value]) => row[key as keyof Row] === value,
      );
    prisma = {
      setting: {
        findMany: vi.fn(async ({ where }) => rows.filter(matches(where))),
        upsert: vi.fn(async ({ where, create, update }) => {
          const key = where.scope_branchId_group_key;
          const row = rows.find(matches(key));
          if (row) Object.assign(row, update);
          else rows.push({ ...create });
        }),
      },
      $transaction: vi.fn(async (fn) => fn(prisma)),
    };
    audit = { record: vi.fn() };
    secrets = new SecretBox({
      get: (name: string) =>
        name === 'ENCRYPTION_KEY' ? 'k'.repeat(32) : 'jwt-secret-for-tests',
    } as never);
    service = new SettingsService(prisma as never, secrets, audit as never);
  });

  it('returns the defaults when nothing is stored', async () => {
    expect(await service.get(GROUP)).toEqual({
      enabled: false,
      limit: 10,
      password: null,
      logo: null,
    });
  });

  it('writes only the keys sent, so the others keep their values', async () => {
    await service.update(GROUP, { enabled: true }, 'admin');
    await service.update(GROUP, { limit: 5 }, 'admin');

    expect(await service.get(GROUP)).toMatchObject({
      enabled: true,
      limit: 5,
    });
    // Zod's partial() fills in defaults; they must not be written.
    expect(rows.map((r) => r.key).sort()).toEqual(['enabled', 'limit']);
  });

  it('refuses unknown keys and invalid values', async () => {
    await expect(
      service.update(GROUP, { nope: 1 }, 'admin'),
    ).rejects.toBeInstanceOf(BadRequestException);
    const error = await service
      .update(GROUP, { limit: 0 }, 'admin')
      .catch((err: BadRequestException) => err);
    expect(
      JSON.stringify((error as BadRequestException).getResponse()),
    ).toMatch(/limit: /);
    expect(prisma.setting.upsert).not.toHaveBeenCalled();
  });

  it('keeps a stored value that no longer fits for that key only', async () => {
    rows.push(
      {
        scope: 'COMPANY',
        branchId: '',
        group: 'test',
        key: 'limit',
        value: 'old format',
        isSecret: false,
      },
      {
        scope: 'COMPANY',
        branchId: '',
        group: 'test',
        key: 'enabled',
        value: true,
        isSecret: false,
      },
    );
    expect(await service.get(GROUP)).toMatchObject({
      enabled: true,
      limit: 10,
    });
  });

  it('encrypts secrets, masks them and keeps them when "••••" comes back', async () => {
    await service.update(GROUP, { password: 'hunter2' }, 'admin');
    const stored = rows.find((r) => r.key === 'password')!;
    expect(stored.isSecret).toBe(true);
    expect(stored.value).not.toContain('hunter2');

    expect((await service.view(GROUP)).password).toBe(SECRET_MASK);
    expect((await service.get(GROUP)).password).toBe('hunter2');

    await service.update(GROUP, { password: SECRET_MASK }, 'admin');
    expect((await service.get(GROUP)).password).toBe('hunter2');

    // The audit log never sees the secret.
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('hunter2');
  });

  it('keeps branch values apart from company values', async () => {
    await service.update(GROUP, { limit: 3 }, 'admin', {
      branchId: 'branch-1',
      label: 'GUL-01 settings',
    });
    expect((await service.get(GROUP)).limit).toBe(10);
    expect((await service.get(GROUP, { branchId: 'branch-1' })).limit).toBe(3);
    expect(rows[0]).toMatchObject({ scope: 'BRANCH', branchId: 'branch-1' });
    expect(audit.record.mock.calls[0][0]).toMatchObject({
      entityId: 'branch-1',
      entityLabel: 'GUL-01 settings',
    });
  });

  it('sets images only through setImage; PATCH may only clear them', async () => {
    await expect(
      service.update(GROUP, { logo: 'public/x.webp' }, 'admin'),
    ).rejects.toThrow(/upload/);

    expect(
      await service.setImage(GROUP, 'logo', 'public/a.webp', 'admin'),
    ).toBeNull();
    expect(
      await service.setImage(GROUP, 'logo', 'public/b.webp', 'admin'),
    ).toBe('public/a.webp');

    await service.update(GROUP, { logo: null }, 'admin');
    expect((await service.get(GROUP)).logo).toBeNull();
  });

  it('records nothing when nothing changes', async () => {
    await service.update(GROUP, { password: SECRET_MASK }, 'admin');
    expect(audit.record).not.toHaveBeenCalled();
  });
});
