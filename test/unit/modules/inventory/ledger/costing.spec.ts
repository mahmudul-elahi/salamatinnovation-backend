import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  issueFrom,
  type LevelState,
  receiveInto,
} from '../../../../../src/modules/inventory/ledger/costing.js';

const d = (value: string | number) => new Decimal(value);
const empty: LevelState = { quantity: 0, value: d(0), avgCost: d(0) };
const text = (level: LevelState) => ({
  quantity: level.quantity,
  value: level.value.toFixed(4),
  avgCost: level.avgCost.toFixed(4),
});

describe('weighted average costing', () => {
  it('values a first receipt at its cost', () => {
    expect(text(receiveInto(empty, 10, d(1000)))).toEqual({
      quantity: 10,
      value: '1000.0000',
      avgCost: '100.0000',
    });
  });

  it('averages receipts at different costs', () => {
    const level = receiveInto(receiveInto(empty, 10, d(1000)), 10, d(1200));
    expect(text(level)).toEqual({
      quantity: 20,
      value: '2200.0000',
      avgCost: '110.0000',
    });
  });

  it('takes units out at the average and keeps the rest of the value', () => {
    const level = receiveInto(empty, 3, d(100));
    const issued = issueFrom(level, 1);
    expect(issued.cost.toFixed(4)).toBe('33.3333');
    expect(text(issued.level)).toEqual({
      quantity: 2,
      value: '66.6667',
      avgCost: '33.3334',
    });
  });

  it('gives the last units the whole remaining value, so nothing is left behind', () => {
    let level = receiveInto(empty, 3, d(100));
    let total = d(0);
    for (let i = 0; i < 3; i++) {
      const issued = issueFrom(level, 1);
      total = total.plus(issued.cost);
      level = issued.level;
    }
    expect(total.toFixed(4)).toBe('100.0000');
    expect(level.quantity).toBe(0);
    expect(level.value.isZero()).toBe(true);
    // The last average is kept for the next sale ahead of a receipt.
    expect(level.avgCost.toFixed(4)).toBe('33.3333');
  });

  it('issues a unit at its own cost when known', () => {
    const level = receiveInto(receiveInto(empty, 1, d(100)), 1, d(300));
    const issued = issueFrom(level, 1, d(300));
    expect(issued.cost.toFixed(4)).toBe('300.0000');
    expect(text(issued.level)).toEqual({
      quantity: 1,
      value: '100.0000',
      avgCost: '100.0000',
    });
  });

  it('never leaves a negative value when a known cost is above it', () => {
    const level = receiveInto(empty, 2, d(100));
    const issued = issueFrom(level, 1, d(500));
    expect(issued.level.value.toFixed(4)).toBe('0.0000');
    expect(issued.level.quantity).toBe(1);
  });

  it('costs units beyond the stock at the last average (negative stock)', () => {
    const level = receiveInto(empty, 2, d(200));
    const issued = issueFrom(level, 3);
    expect(issued.cost.toFixed(4)).toBe('300.0000');
    expect(text(issued.level)).toEqual({
      quantity: -1,
      value: '0.0000',
      avgCost: '100.0000',
    });
  });

  it('values what is left after a receipt into negative stock at the new cost', () => {
    const negative: LevelState = { quantity: -2, value: d(0), avgCost: d(100) };
    expect(text(receiveInto(negative, 5, d(600)))).toEqual({
      quantity: 3,
      value: '360.0000',
      avgCost: '120.0000',
    });
    expect(text(receiveInto(negative, 1, d(120)))).toEqual({
      quantity: -1,
      value: '0.0000',
      avgCost: '120.0000',
    });
  });

  it('keeps 4 decimals', () => {
    const level = receiveInto(empty, 3, d('100.00005'));
    expect(level.value.toFixed()).toBe('100.0001');
    expect(level.avgCost.toFixed()).toBe('33.3334');
  });

  it('refuses counts that are not whole numbers above 0, and negative costs', () => {
    expect(() => receiveInto(empty, 0, d(1))).toThrow();
    expect(() => receiveInto(empty, 1.5, d(1))).toThrow();
    expect(() => receiveInto(empty, 1, d(-1))).toThrow();
    expect(() => issueFrom(empty, -1)).toThrow();
  });

  it('keeps value and count in step over many random changes', () => {
    let level = empty;
    let moved = d(0);
    let seed = 7;
    const random = () => {
      seed = (seed * 48271) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < 500; i++) {
      if (level.quantity <= 0 || random() < 0.5) {
        const quantity = 1 + Math.floor(random() * 5);
        const next = receiveInto(
          level,
          quantity,
          d(Math.floor(random() * 100000)).div(100),
        );
        moved = moved.plus(next.value.minus(level.value));
        level = next;
      } else {
        const quantity = 1 + Math.floor(random() * level.quantity);
        const issued = issueFrom(level, quantity);
        moved = moved.plus(issued.level.value.minus(level.value));
        level = issued.level;
      }
      expect(level.value.isNegative()).toBe(false);
      expect(level.value.decimalPlaces()).toBeLessThanOrEqual(4);
    }
    expect(moved.eq(level.value)).toBe(true);
  });
});
