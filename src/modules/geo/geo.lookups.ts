import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ApiProperty } from '@nestjs/swagger';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import type { LookupRequest } from '../lookups/lookup-kind.js';
import { GeoService } from './geo.service.js';

export class AreaLookupItemDto {
  @ApiProperty({ description: 'Area ID' }) id!: string;
  @ApiProperty({ example: 'Gulshan-1 (Gulshan)' }) label!: string;
  @ApiProperty() districtId!: number;
  @ApiProperty({ type: String, nullable: true, example: 'Gulshan' })
  thana!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '1212' })
  postcode!: string | null;
}

/** Lookups `countries`, `districts` and `areas` (Laravel `selected/countries`, `selected/districts`, `selected/{id}/districts/areas`). */
@Injectable()
export class GeoLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly geo: GeoService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      kind: 'countries',
      description: 'Countries, by name',
      find: async (request) =>
        pick(
          await this.geo.countries(),
          request,
          (c) => `${c.name} ${c.code}`,
        ).map((c) => ({ id: String(c.id), label: c.name, code: c.code })),
    });
    this.registry.register({
      kind: 'districts',
      description: 'Districts of Bangladesh, by name',
      find: async (request) =>
        pick(await this.geo.districts(), request, (d) => d.name).map((d) => ({
          id: String(d.id),
          label: d.name,
        })),
    });
    this.registry.register({
      kind: 'areas',
      description:
        'Delivery areas with thana and postcode; in one district with districtId',
      filters: { districtId: 'District ID' },
      item: AreaLookupItemDto,
      find: async (request) => {
        const raw = request.filters.districtId;
        const districtId = raw === undefined ? undefined : Number(raw);
        if (districtId !== undefined && !Number.isInteger(districtId)) {
          throw new BadRequestException('districtId must be a whole number.');
        }
        const areas = (await this.geo.areas()).filter(
          (a) => districtId === undefined || a.districtId === districtId,
        );
        return pick(
          areas,
          request,
          (a) => `${a.name} ${a.thana ?? ''} ${a.postcode ?? ''}`,
        ).map((a) => ({
          id: String(a.id),
          label:
            a.thana && a.thana !== a.name ? `${a.name} (${a.thana})` : a.name,
          districtId: a.districtId,
          thana: a.thana,
          postcode: a.postcode,
        }));
      },
    });
  }
}

/**
 * The chosen ids, or the rows whose text contains the search (see
 * `searchText`), up to the limit. Names that start with the search come
 * first: "Gulshan-1" also matches every "Gulshan 1212" by its postcode.
 */
function pick<T extends { id: number; name: string }>(
  rows: T[],
  { ids, search, limit }: LookupRequest,
  text: (row: T) => string,
): T[] {
  if (ids) {
    const wanted = new Set(ids.map(Number));
    return rows.filter((row) => wanted.has(row.id));
  }
  const needle = searchText(search ?? '');
  if (!needle) return rows.slice(0, limit);
  const found = rows.filter((row) => searchText(text(row)).includes(needle));
  const first = found.filter((row) => searchText(row.name).startsWith(needle));
  return [...new Set([...first, ...found])].slice(0, limit);
}

/**
 * Text as a search compares it: lower case, with brackets, hyphens and other
 * signs read as a space. So the label "12 Tala (Tejgaon)" finds its own
 * area, and "Gulshan 1" finds "Gulshan-1".
 */
function searchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}
