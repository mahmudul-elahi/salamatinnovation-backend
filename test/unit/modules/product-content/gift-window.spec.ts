import { describe, expect, it } from 'vitest';
import { givesGifts } from '../../../../src/modules/product-content/gift-window.js';

const day = (text: string) => new Date(`${text}T00:00:00.000Z`);
const today = day('2026-12-15');

describe('givesGifts', () => {
  it.each([
    ['no dates', null, null, true],
    ['its first day', '2026-12-15', null, true],
    ['its last day', null, '2026-12-15', true],
    ['the day before it starts', '2026-12-16', null, false],
    ['the day after it ends', '2026-12-01', '2026-12-14', false],
  ])('%s', (_, start, end, expected) => {
    const rule = {
      isActive: true,
      startDate: start ? day(start) : null,
      endDate: end ? day(end) : null,
    };
    expect(givesGifts(rule, today)).toBe(expected);
    expect(givesGifts({ ...rule, isActive: false }, today)).toBe(false);
  });
});
