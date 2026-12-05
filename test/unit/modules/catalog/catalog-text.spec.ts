import { describe, expect, it } from 'vitest';
import {
  freeSlug,
  normalizeTags,
  pickSlug,
  SLUG_PATTERN,
  slugify,
  variantName,
  variantSignature,
} from '../../../../src/modules/catalog/catalog-text.js';

describe('slugify', () => {
  it.each([
    ['Samsung Galaxy S24 / 8GB', 'samsung-galaxy-s24-8gb'],
    ['  Chargers & Cables  ', 'chargers-cables'],
    ['iPhone 15 Pro Max', 'iphone-15-pro-max'],
    ['মোবাইল ফোন', 'মোবাইল-ফোন'],
    ['***', ''],
  ])('%s -> %s', (name, slug) => {
    expect(slugify(name)).toBe(slug);
  });

  it('makes slugs the slug rule accepts', () => {
    expect(SLUG_PATTERN.test(slugify('Galaxy S24 Ultra (12GB)'))).toBe(true);
    expect(SLUG_PATTERN.test('Has-Capitals')).toBe(false);
    expect(SLUG_PATTERN.test('double--dash')).toBe(false);
  });
});

describe('free slugs', () => {
  it('adds the first free number', () => {
    expect(freeSlug('galaxy', new Set())).toBe('galaxy');
    expect(freeSlug('galaxy', new Set(['galaxy', 'galaxy-2']))).toBe(
      'galaxy-3',
    );
    expect(freeSlug('', new Set())).toBe('item');
  });

  it('asks for the slugs starting with the base', async () => {
    const asked: string[] = [];
    const slug = await pickSlug('Galaxy S24', async (prefix) => {
      asked.push(prefix);
      return ['galaxy-s24', 'galaxy-s24-ultra'];
    });
    expect(asked).toEqual(['galaxy-s24']);
    expect(slug).toBe('galaxy-s24-2');
  });
});

describe('variants', () => {
  it('signs a combination whatever the order of its values', () => {
    expect(variantSignature(['b', 'a', 'c'])).toBe(
      variantSignature(['c', 'b', 'a']),
    );
  });

  it('names a variant in the attribute order', () => {
    expect(
      variantName(
        [
          { attributeId: 'color', value: 'Black' },
          { attributeId: 'ram', value: '8GB' },
        ],
        ['ram', 'color'],
      ),
    ).toBe('8GB / Black');
  });
});

describe('normalizeTags', () => {
  it('splits, trims and removes repeats', () => {
    expect(normalizeTags(' 5g, phone ,,5g')).toEqual(['5g', 'phone']);
    expect(normalizeTags(['a', ' a ', 'b'])).toEqual(['a', 'b']);
  });

  it('leaves anything else for validation to refuse', () => {
    expect(normalizeTags(5)).toBe(5);
    expect(normalizeTags([1])).toEqual([1]);
  });
});
