import { beforeEach, describe, expect, it } from 'vitest';
import { GeoLookups } from '../../../../src/modules/geo/geo.lookups.js';
import type { GeoService } from '../../../../src/modules/geo/geo.service.js';
import type {
  LookupKind,
  LookupRequest,
} from '../../../../src/modules/lookups/lookup-kind.js';
import type { LookupRegistry } from '../../../../src/modules/lookups/lookup.registry.js';

const AREAS = [
  {
    id: 1,
    name: '12 Tala',
    thana: 'Tejgaon',
    postcode: '1208',
    districtId: 1,
  },
  {
    id: 5,
    name: 'Baridhara',
    thana: 'Gulshan',
    postcode: '1212',
    districtId: 1,
  },
  {
    id: 2,
    name: 'Gulshan-1',
    thana: 'Gulshan',
    postcode: '1212',
    districtId: 1,
  },
  {
    id: 3,
    name: 'Mirpur',
    thana: 'Mirpur',
    postcode: '1216',
    districtId: 1,
  },
  { id: 4, name: 'গুলশান', thana: null, postcode: null, districtId: 2 },
];

describe('area lookup search', () => {
  let areas: LookupKind;

  beforeEach(() => {
    const kinds: LookupKind[] = [];
    new GeoLookups(
      {
        register: (kind: LookupKind) => kinds.push(kind),
      } as unknown as LookupRegistry,
      { areas: async () => AREAS } as unknown as GeoService,
    ).onModuleInit();
    areas = kinds.find((kind) => kind.kind === 'areas')!;
  });

  const search = async (text?: string) =>
    (
      await areas.find({
        search: text,
        limit: 20,
        filters: {},
      } as unknown as LookupRequest)
    ).map((item) => item.id);

  it('finds every area by the label it returns', async () => {
    const all = await areas.find({
      limit: 20,
      filters: {},
    } as unknown as LookupRequest);
    expect(all.map((item) => item.label)).toContain('12 Tala (Tejgaon)');
    for (const { id, label } of all) {
      expect(await search(label)).toContain(id);
    }
  });

  it.each([
    ['12 Tala (Tejgaon)', ['1']],
    ['12 tala tejgaon', ['1']],
    ['12 Tala (Tej', ['1']],
    ['Gulshan 1', ['2', '5']],
    ['Gulshan-1', ['2', '5']],
    ['Gulshan-1 (Gulshan)', ['2']],
    ['1216', ['3']],
    ['গুলশান', ['4']],
    ['nowhere', []],
  ])('%s', async (text, ids) => {
    expect(await search(text)).toEqual(ids);
  });

  it('gives everything while only a sign is typed', async () => {
    expect(await search('(')).toHaveLength(AREAS.length);
  });
});
