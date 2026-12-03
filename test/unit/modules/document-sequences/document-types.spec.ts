import { describe, expect, it, vi } from 'vitest';
import { DocumentType } from '@prisma/client';
import {
  DOCUMENT_FORMATS,
  formatDocumentNumber,
} from '../../../../src/modules/document-sequences/document-types.js';
import { DocumentSequenceService } from '../../../../src/modules/document-sequences/document-sequence.service.js';

describe('document numbers', () => {
  it('have a distinct prefix for every kind', () => {
    const prefixes = Object.values(DocumentType).map(
      (type) => DOCUMENT_FORMATS[type].prefix,
    );
    expect(new Set(prefixes).size).toBe(prefixes.length);
  });

  it("keep Laravel's prefixes and six digits", () => {
    const at = new Date('2026-12-03T10:00:00Z');
    expect(formatDocumentNumber('SALE', 123, at, 'Asia/Dhaka')).toBe(
      'PS-000123',
    );
    expect(formatDocumentNumber('PURCHASE', 7, at, 'Asia/Dhaka')).toBe(
      'PP-000007',
    );
    expect(
      formatDocumentNumber('SUPPLIER_ADVANCE', 1_234_567, at, 'Asia/Dhaka'),
    ).toBe('SADV-1234567');
  });

  it('put the business date in order numbers', () => {
    // 20:00 UTC on the 2nd is already the 3rd in Dhaka (UTC+6).
    const at = new Date('2026-12-02T20:00:00Z');
    expect(formatDocumentNumber('ORDER', 42, at, 'Asia/Dhaka')).toBe(
      'ORD-20261203-000042',
    );
    expect(formatDocumentNumber('ORDER', 42, at, 'UTC')).toBe(
      'ORD-20261202-000042',
    );
  });

  it('take the next value inside the caller’s transaction', async () => {
    const tx = { $queryRaw: vi.fn().mockResolvedValue([{ lastValue: 9 }]) };
    const settings = { get: vi.fn().mockResolvedValue({ timeZone: 'UTC' }) };
    const service = new DocumentSequenceService(settings as never);

    expect(await service.next(tx as never, 'SALE')).toEqual({
      value: 9,
      number: 'PS-000009',
    });
    // Through the transaction, so it never needs a second connection.
    expect(settings.get).toHaveBeenCalledWith(expect.anything(), {}, tx);
    const sql = (tx.$queryRaw.mock.calls[0][0] as string[]).join('?');
    expect(sql).toMatch(/ON CONFLICT/);
    expect(sql).toMatch(/RETURNING/);
  });
});
