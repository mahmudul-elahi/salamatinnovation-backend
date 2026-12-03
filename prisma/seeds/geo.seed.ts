import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PrismaClient } from '@prisma/client';

interface GeoData {
  countries: { id: number; code: string; name: string }[];
  districts: { id: number; name: string }[];
  areas: {
    id: number;
    districtId: number;
    name: string;
    thana: string | null;
    postcode: string | null;
  }[];
}

/**
 * Countries, districts and areas with Laravel's ids. Adds the missing ones
 * and leaves existing rows alone (an area renamed in the app stays renamed).
 */
export async function seedGeo(prisma: PrismaClient): Promise<void> {
  const data = JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'data/geo.json'), 'utf8'),
  ) as GeoData;
  const countries = await prisma.country.createMany({
    data: data.countries,
    skipDuplicates: true,
  });
  const districts = await prisma.district.createMany({
    data: data.districts,
    skipDuplicates: true,
  });
  const areas = await prisma.area.createMany({
    data: data.areas,
    skipDuplicates: true,
  });
  console.log(
    `[SEED] Geo: ${countries.count} countries, ${districts.count} districts, ${areas.count} areas added.`,
  );
}
