import { BadRequestException, Injectable } from '@nestjs/common';
import type { Area, Country, District } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { joinAddress } from './address.js';

/** Place ids as a request gives them. */
export interface PlaceInput {
  countryId?: number | null;
  districtId?: number | null;
  areaId?: number | null;
}

/** A place with its parts resolved, for an address line. */
export interface PlaceParts extends PlaceInput {
  street?: string | null;
  postcode?: string | null;
}

/** Names for responses. */
export interface PlaceNames {
  country: { id: number; name: string; code: string } | null;
  district: { id: number; name: string } | null;
  area: {
    id: number;
    name: string;
    thana: string | null;
    postcode: string | null;
  } | null;
}

const TTL_MS = 10 * 60_000;

/**
 * Countries, districts and areas (about 2,300 rows that change only with a
 * seed), kept in memory: checks the ids a request sends, and writes
 * addresses as one line.
 */
@Injectable()
export class GeoService {
  private cache: {
    loadedAt: number;
    countries: Map<number, Country>;
    districts: Map<number, District>;
    areas: Map<number, Area>;
  } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * The ids, checked: each must exist, and an area must lie in the district.
   * An area without a district gets its district. 400 otherwise.
   */
  async check<T extends PlaceInput>(input: T): Promise<T> {
    const geo = await this.load();
    const problems: string[] = [];
    if (input.countryId != null && !geo.countries.has(input.countryId)) {
      problems.push(`countryId ${input.countryId} does not exist.`);
    }
    if (input.districtId != null && !geo.districts.has(input.districtId)) {
      problems.push(`districtId ${input.districtId} does not exist.`);
    }
    let districtId = input.districtId;
    if (input.areaId != null) {
      const area = geo.areas.get(input.areaId);
      if (!area) {
        problems.push(`areaId ${input.areaId} does not exist.`);
      } else if (districtId != null && area.districtId !== districtId) {
        problems.push(
          `Area ${area.name} is not in district ${geo.districts.get(districtId)?.name ?? districtId}.`,
        );
      } else {
        districtId = area.districtId;
      }
    }
    if (problems.length > 0) throw new BadRequestException(problems);
    return districtId === input.districtId ? input : { ...input, districtId };
  }

  async names(place: PlaceInput): Promise<PlaceNames> {
    const geo = await this.load();
    const country =
      place.countryId != null ? geo.countries.get(place.countryId) : undefined;
    const district =
      place.districtId != null
        ? geo.districts.get(place.districtId)
        : undefined;
    const area = place.areaId != null ? geo.areas.get(place.areaId) : undefined;
    return {
      country: country
        ? { id: country.id, name: country.name, code: country.code }
        : null,
      district: district ? { id: district.id, name: district.name } : null,
      area: area
        ? {
            id: area.id,
            name: area.name,
            thana: area.thana,
            postcode: area.postcode,
          }
        : null,
    };
  }

  /**
   * "Shop C-39/B, Mirpur 1, Mirpur Model, Dhaka, 1216, Bangladesh": street,
   * area, thana, district (the area's when not given), postcode (given, or
   * the area's), country. Empty when there is nothing.
   */
  async addressLine(place: PlaceParts): Promise<string> {
    const geo = await this.load();
    const area = place.areaId != null ? geo.areas.get(place.areaId) : undefined;
    const districtId = place.districtId ?? area?.districtId;
    const district =
      districtId != null ? geo.districts.get(districtId) : undefined;
    const country =
      place.countryId != null ? geo.countries.get(place.countryId) : undefined;
    return joinAddress(place.street, [
      area?.name,
      area?.thana,
      district?.name,
      place.postcode || area?.postcode,
      country?.name,
    ]);
  }

  async countries(): Promise<Country[]> {
    return [...(await this.load()).countries.values()];
  }

  async districts(): Promise<District[]> {
    return [...(await this.load()).districts.values()];
  }

  async areas(): Promise<Area[]> {
    return [...(await this.load()).areas.values()];
  }

  private async load() {
    if (this.cache && Date.now() - this.cache.loadedAt < TTL_MS) {
      return this.cache;
    }
    const [countries, districts, areas] = await Promise.all([
      this.prisma.country.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.district.findMany({ orderBy: { name: 'asc' } }),
      this.prisma.area.findMany({ orderBy: { name: 'asc' } }),
    ]);
    this.cache = {
      loadedAt: Date.now(),
      countries: new Map(countries.map((c) => [c.id, c])),
      districts: new Map(districts.map((d) => [d.id, d])),
      areas: new Map(areas.map((a) => [a.id, a])),
    };
    return this.cache;
  }
}
