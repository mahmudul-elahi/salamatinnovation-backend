import { assetValue } from '../../../../src/modules/assets/asset-value.js';

describe('assetValue', () => {
  const value = (rate: number, lifespanMonths: number | null, today: string) =>
    assetValue(
      { purchaseCost: 36000, purchaseDate: new Date('2025-01-15') },
      { depreciationRate: rate, lifespanMonths },
      new Date(today),
    ).toNumber();

  it.each([
    [0, 36, '2025-02-14', 36000],
    [0, 36, '2025-02-15', 35000],
    [0, 36, '2026-01-15', 24000],
    [0, 36, '2030-01-01', 0],
    [20, 36, '2026-01-15', 28800],
    [0, null, '2030-01-01', 36000],
    [0, 36, '2024-01-01', 36000],
  ])('rate %d, life %s, on %s: %d', (rate, life, today, expected) => {
    expect(value(rate, life, today)).toBe(expected);
  });
});
