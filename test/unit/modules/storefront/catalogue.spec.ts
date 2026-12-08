import {
  type CatalogueProduct,
  findProducts,
  readQuery,
  scoreOf,
} from '../../../../src/modules/storefront/catalogue/catalogue.js';

const product = (
  id: string,
  more: Partial<CatalogueProduct> = {},
): CatalogueProduct => ({
  id,
  name: id,
  slug: id,
  headline: null,
  imageUrl: null,
  brand: null,
  category: { id: 'c1', name: 'C', slug: 'c' },
  variantId: id,
  price: '100.00',
  regularPrice: '100.00',
  offerTitle: null,
  inStock: true,
  isPreorder: false,
  displayFlags: [],
  isRefurbished: false,
  rating: null,
  reviewCount: 0,
  createdAt: new Date('2026-01-01'),
  sortNumber: null,
  words: '',
  ...more,
});
const brand = (slug: string) => ({ id: slug, name: slug, slug });
const ids = (...args: Parameters<typeof findProducts>) =>
  findProducts(...args).items.map((p) => p.id);

describe('catalogue search', () => {
  const s24 = { name: 'Samsung Galaxy S24', words: 'SM-S921 Android Phones' };
  const score = (text: string, p = s24) => scoreOf(p, readQuery(text));

  it.each(['samsung', 'galaxy s24', 'galaxys24', 's24 samsung', 'samsnug'])(
    'finds "%s"',
    (text) => expect(score(text)).toBeGreaterThan(0),
  );

  it.each(['s23', 'galaxy s25', 'iphone', 's', '--', 'samsung charger'])(
    'does not find "%s"',
    (text) => expect(score(text)).toBe(0),
  );

  it('joins what we write as one word', () => {
    const phone = { name: 'iPhone 15', words: '' };
    expect(score('i phone', phone)).toBe(1000);
    expect(readQuery('Air Pods pro').words).toEqual(['airpods', 'pro']);
  });

  it('puts names before codes and brands', () => {
    expect(score('galaxy')).toBeGreaterThan(score('android'));
  });
});

describe('catalogue lists', () => {
  it('shows what can be ordered first, then by number, then the newest', () => {
    expect(
      ids(
        [
          product('gone', { inStock: false, sortNumber: 1 }),
          product('old'),
          product('new', { createdAt: new Date('2026-02-01') }),
          product('first', { sortNumber: 1 }),
          product('preorder', {
            inStock: false,
            isPreorder: true,
            sortNumber: 2,
          }),
        ],
        {},
      ),
    ).toEqual(['first', 'preorder', 'new', 'old', 'gone']);
  });

  it('sorts prices as numbers', () => {
    const list = [
      product('a', { price: '1000.00' }),
      product('b', { price: '99.00' }),
    ];
    expect(ids(list, { sort: 'price_asc' })).toEqual(['b', 'a']);
    expect(ids(list, { sort: 'price_desc' })).toEqual(['a', 'b']);
  });

  it('filters, and offers the brands apart from the one chosen', () => {
    const list = [
      product('a', { brand: brand('x'), price: '50.00' }),
      product('b', { brand: brand('y') }),
      product('c', {
        brand: brand('z'),
        category: { id: 'c2', name: '', slug: '' },
      }),
    ];
    const found = findProducts(list, {
      brands: ['x'],
      categoryIds: new Set(['c1']),
    });
    expect(found.items.map((p) => p.id)).toEqual(['a']);
    expect(found.brands.map((b) => b.slug)).toEqual(['x', 'y']);
    expect(ids(list, { minPrice: 60, categoryIds: new Set(['c1']) })).toEqual([
      'b',
    ]);
    expect(ids(list, { isRefurbished: true })).toEqual([]);
    expect(ids(list, { since: new Date('2026-06-01') })).toEqual([]);
  });

  it('does not change the list it is given', () => {
    const list = [product('b', { inStock: false }), product('a')];
    findProducts(list, {});
    expect(list.map((p) => p.id)).toEqual(['b', 'a']);
  });
});
