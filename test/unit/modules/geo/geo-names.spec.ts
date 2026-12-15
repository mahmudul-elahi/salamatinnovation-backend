import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../../../../src/database/prisma.service.js';
import { GeoService } from '../../../../src/modules/geo/geo.service.js';

const districts = [
  { id: 1, name: 'Dhaka' },
  { id: 2, name: 'Chattogram' },
];
const areas = [
  { id: 10, districtId: 1, name: 'Mirpur', thana: null, postcode: '1216' },
  { id: 11, districtId: 1, name: 'Sadar', thana: null, postcode: null },
  { id: 20, districtId: 2, name: 'Sadar', thana: null, postcode: null },
];

function geo(): GeoService {
  const prisma = {
    country: { findMany: vi.fn().mockResolvedValue([]) },
    district: { findMany: vi.fn().mockResolvedValue(districts) },
    area: { findMany: vi.fn().mockResolvedValue(areas) },
  };
  return new GeoService(prisma as unknown as PrismaService);
}

describe('GeoService.idsByName', () => {
  it('finds a district by name, ignoring case, spaces and a suffix', async () => {
    await expect(
      geo().idsByName({ districtName: '  dhaka   District ' }),
    ).resolves.toEqual({ districtId: 1 });
  });

  it('finds an area inside the named district', async () => {
    await expect(
      geo().idsByName({ districtName: 'Chattogram', areaName: 'sadar' }),
    ).resolves.toEqual({ districtId: 2, areaId: 20 });
  });

  it('finds an area inside a district given by id', async () => {
    await expect(
      geo().idsByName({ districtId: 1, areaName: 'Sadar' }),
    ).resolves.toEqual({ areaId: 11 });
  });

  it('finds an area whose name is unique without a district', async () => {
    await expect(geo().idsByName({ areaName: 'Mirpur' })).resolves.toEqual({
      areaId: 10,
    });
  });

  it('refuses an area name shared by several districts', async () => {
    await expect(geo().idsByName({ areaName: 'Sadar' })).rejects.toThrow(
      /send the district too/,
    );
  });

  it('refuses a name that matches nothing', async () => {
    await expect(
      geo().idsByName({ districtName: 'Atlantis' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      geo().idsByName({ districtId: 2, areaName: 'Mirpur' }),
    ).rejects.toThrow(/in that district/);
  });

  it('changes nothing without names', async () => {
    await expect(geo().idsByName({ districtId: 1 })).resolves.toEqual({});
  });
});
