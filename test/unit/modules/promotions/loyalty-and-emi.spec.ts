import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import { emiPlan } from '../../../../src/modules/promotions/emi-math.js';
import {
  earnedPoints,
  nextTier,
  tierFor,
} from '../../../../src/modules/promotions/loyalty-math.js';

const tiers = [
  { id: 'g', name: 'Gold', minPoints: 500 },
  { id: 's', name: 'Silver', minPoints: 100 },
];

describe('elite tiers (Laravel PointService)', () => {
  it.each([
    [99, undefined, 'Silver'],
    [100, 'Silver', 'Gold'],
    [499, 'Silver', 'Gold'],
    [500, 'Gold', undefined],
  ])('%i points', (points, tier, next) => {
    expect(tierFor(tiers, points)?.name).toBe(tier);
    expect(nextTier(tiers, points)?.name).toBe(next);
  });
});

describe('earnedPoints', () => {
  const lines = [
    { key: 'v1', quantity: 2, points: 20 },
    { key: 'unit', quantity: 1, points: 50 },
    { key: 'v1', quantity: 1, points: 5 },
  ];

  it('gives every line its points when nothing came back', () => {
    expect(
      earnedPoints(
        lines,
        new Map([
          ['v1', 3],
          ['unit', 1],
        ]),
      ),
    ).toBe(75);
  });

  it('counts only what the customer kept', () => {
    expect(earnedPoints(lines, new Map([['v1', 1]]))).toBe(10);
    expect(earnedPoints(lines, new Map([['unit', 1]]))).toBe(50);
    expect(earnedPoints(lines, new Map())).toBe(0);
  });
});

describe('emiPlan', () => {
  it('rounds to whole taka, as Laravel', () => {
    expect(emiPlan(new Decimal(45999), 12, new Decimal('7.5'))).toEqual({
      total: '49449.00',
      monthly: '4121.00',
    });
  });
});
