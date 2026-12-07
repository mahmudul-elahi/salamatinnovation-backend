import { StockReason } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import {
  IN_REASONS,
  ISSUE_EVENT,
  isValidSerial,
  normalizeSerial,
  OUT_REASONS,
  RECEIPT_EVENT,
  RECEIVABLE,
  randomSerial,
  STATUS_AFTER_ISSUE,
} from '../../../../../src/modules/inventory/ledger/serials.js';

describe('serial numbers', () => {
  it('are stored trimmed and upper-case', () => {
    expect(normalizeSerial('  r58n12abcde ')).toBe('R58N12ABCDE');
  });

  it.each(['356789104512345', 'R58N12ABCDE', 'SN-2024/001', 'A.B_C'])(
    'accepts %s',
    (serial) => expect(isValidSerial(serial)).toBe(true),
  );

  it.each(['', 'AB', '-ABC', 'ABC-', 'AB C', 'ÄBC', 'A'.repeat(101)])(
    'refuses "%s"',
    (serial) => expect(isValidSerial(serial)).toBe(false),
  );

  it('makes random 12-digit numbers that never start with 0', () => {
    for (let i = 0; i < 200; i++) {
      const serial = randomSerial();
      expect(serial).toMatch(/^[1-9]\d{11}$/);
      expect(isValidSerial(serial)).toBe(true);
    }
  });
});

describe('serial rules per reason', () => {
  it('records an event for every receipt reason a document posts', () => {
    for (const reason of IN_REASONS) {
      if (reason === StockReason.TRANSFER_IN) continue;
      expect(RECEIPT_EVENT[reason], reason).toBeDefined();
    }
  });

  it('gives every issue reason a status and an event', () => {
    for (const reason of OUT_REASONS) {
      if (reason === StockReason.TRANSFER_OUT) continue;
      expect(STATUS_AFTER_ISSUE[reason], reason).toBeDefined();
      expect(ISSUE_EVENT[reason], reason).toBeDefined();
    }
  });

  it('takes sold units back in trade, but never units in stock', () => {
    expect(RECEIVABLE[StockReason.TRADE_IN]).toContain('SOLD');
    expect(RECEIVABLE[StockReason.TRADE_IN]).not.toContain('IN_STOCK');
    expect(RECEIVABLE[StockReason.SALE_UNDONE]).toEqual(['SOLD']);
  });

  it('marks sold, returned, damaged and lost units for what happened', () => {
    expect(STATUS_AFTER_ISSUE[StockReason.SALE]).toBe('SOLD');
    expect(STATUS_AFTER_ISSUE[StockReason.PURCHASE_RETURN]).toBe(
      'RETURNED_TO_SUPPLIER',
    );
    expect(STATUS_AFTER_ISSUE[StockReason.DAMAGE]).toBe('DAMAGED');
    expect(STATUS_AFTER_ISSUE[StockReason.LOSS]).toBe('LOST');
  });
});
