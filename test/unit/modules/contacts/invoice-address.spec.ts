import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../../src/database/prisma.service.js';
import { ContactDetailsService } from '../../../../src/modules/contacts/contact-details.service.js';
import type { ContactRow } from '../../../../src/modules/contacts/contact-row.js';
import { GeoService } from '../../../../src/modules/geo/geo.service.js';

// Ported from Laravel tests/Feature/Models/Pos/Contact/ContactTest.php.
const BANGLADESH = 1;
const DHAKA = 1;
const MIRPUR = 1;

interface Saved {
  street: string | null;
  areaId?: number | null;
  isDefault: boolean;
  createdAt: Date;
}

describe('ContactDetailsService.invoiceAddress', () => {
  let saved: Saved[];
  let service: ContactDetailsService;

  beforeEach(() => {
    saved = [];
    const prisma = {
      country: {
        findMany: vi
          .fn()
          .mockResolvedValue([
            { id: BANGLADESH, code: 'BD', name: 'Bangladesh' },
          ]),
      },
      district: {
        findMany: vi.fn().mockResolvedValue([{ id: DHAKA, name: 'Dhaka' }]),
      },
      area: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: MIRPUR,
            districtId: DHAKA,
            name: 'Mirpur 1',
            thana: 'Mirpur Model',
            postcode: '1216',
          },
        ]),
      },
      // Default first, then newest: what the service asks the database for.
      contactAddress: {
        findFirst: vi.fn(async () => {
          const sorted = [...saved].sort(
            (a, b) =>
              Number(b.isDefault) - Number(a.isDefault) ||
              b.createdAt.getTime() - a.createdAt.getTime(),
          );
          const first = sorted[0];
          return first
            ? {
                street: first.street,
                areaId: first.areaId ?? null,
                districtId: null,
                countryId: null,
                postcode: null,
              }
            : null;
        }),
      },
    } as unknown as PrismaService;
    service = new ContactDetailsService(
      prisma,
      {} as never,
      {} as never,
      {} as never,
      new GeoService(prisma),
    );
  });

  const contact = (fields: Partial<ContactRow> = {}) =>
    ({
      id: 'contact-1',
      address: null,
      areaId: null,
      districtId: null,
      countryId: null,
      postcode: null,
      ...fields,
    }) as ContactRow;

  it('lists all six address fields in order', async () => {
    expect(
      await service.invoiceAddress(
        contact({
          address: 'Shop C-39/B',
          areaId: MIRPUR,
          districtId: DHAKA,
          countryId: BANGLADESH,
        }),
      ),
    ).toBe('Shop C-39/B, Mirpur 1, Mirpur Model, Dhaka, 1216, Bangladesh');
  });

  it('does not repeat an area or district typed in the street', async () => {
    expect(
      await service.invoiceAddress(
        contact({
          address: 'Shop C-39/B, Mirpur 1, Mirpur Model, Dhaka-1216',
          areaId: MIRPUR,
          districtId: DHAKA,
        }),
      ),
    ).toBe('Shop C-39/B, Mirpur 1, Mirpur Model, Dhaka-1216');
  });

  it('falls back to the default saved address', async () => {
    saved.push(
      {
        street: 'Default house',
        areaId: MIRPUR,
        isDefault: true,
        createdAt: new Date('2026-01-01'),
      },
      {
        street: 'Newer office',
        isDefault: false,
        createdAt: new Date('2026-02-01'),
      },
    );
    expect(await service.invoiceAddress(contact())).toBe(
      'Default house, Mirpur 1, Mirpur Model, Dhaka, 1216',
    );
  });

  it('falls back to the latest saved address when none is default', async () => {
    saved.push(
      {
        street: 'Older house',
        isDefault: false,
        createdAt: new Date('2026-01-01'),
      },
      {
        street: 'Newer office',
        isDefault: false,
        createdAt: new Date('2026-02-01'),
      },
    );
    expect(await service.invoiceAddress(contact())).toBe('Newer office');
  });

  it("prefers the contact's own address over saved ones", async () => {
    saved.push({
      street: 'Saved house',
      isDefault: true,
      createdAt: new Date('2026-01-01'),
    });
    expect(
      await service.invoiceAddress(contact({ address: 'Counter address' })),
    ).toBe('Counter address');
  });

  it('is empty when the contact has no address anywhere', async () => {
    expect(await service.invoiceAddress(contact())).toBe('');
  });
});
