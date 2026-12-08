import {
  productRefreshes,
  REFRESH_RULES,
} from '../../../../src/modules/cms/refresh/refresh.js';

describe('website refresh', () => {
  it('refreshes a product, its brand and category, and the lists', () => {
    expect(
      productRefreshes({
        slug: 'p',
        brand: { slug: 'b' },
        category: { slug: 'c' },
      }),
    ).toEqual([
      { type: 'product', slug: 'p' },
      { type: 'category', slug: 'c' },
      { type: 'brand', slug: 'b' },
      { type: 'featured-products', slug: null },
      { type: 'shop', slug: null },
    ]);
    expect(
      productRefreshes({ slug: 'p', brand: null, category: { slug: 'c' } }).map(
        (job) => job.type,
      ),
    ).not.toContain('brand');
  });

  it('leaves internal records alone', () => {
    expect(REFRESH_RULES.Slider?.type).toBe('slider');
    for (const entity of ['Sale', 'Payslip', 'User', 'ContactMessage']) {
      expect(REFRESH_RULES[entity]).toBeUndefined();
    }
  });
});
