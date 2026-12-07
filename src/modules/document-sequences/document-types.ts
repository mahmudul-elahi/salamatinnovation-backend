import { DocumentType } from '@prisma/client';

export interface DocumentFormat {
  prefix: string;
  /** The number carries the business date: ORD-20261203-000123. */
  dated?: boolean;
}

/**
 * How each kind of document is numbered: prefix and six digits, as in
 * Laravel, so staff and migrated records keep the numbers they know.
 * UNRECORDED_PURCHASE, WARRANTY_REQUEST, JOURNAL_ENTRY and OTHER_INCOME are
 * new series.
 */
export const DOCUMENT_FORMATS: Record<DocumentType, DocumentFormat> = {
  SALE: { prefix: 'PS-' },
  SALE_RETURN: { prefix: 'SR-' },
  SALE_RETURN_REFUND: { prefix: 'SRT-' },
  PURCHASE: { prefix: 'PP-' },
  PURCHASE_RETURN: { prefix: 'PR-' },
  UNRECORDED_PURCHASE: { prefix: 'UP-' },
  CUSTOMER_PAYMENT: { prefix: 'CLT-' },
  SUPPLIER_PAYMENT: { prefix: 'SLT-' },
  CUSTOMER_ADVANCE: { prefix: 'ADV-' },
  SUPPLIER_ADVANCE: { prefix: 'SADV-' },
  STOCK_TRANSFER: { prefix: 'ST-' },
  STOCK_ADJUSTMENT: { prefix: 'ADJ-' },
  DAMAGE: { prefix: 'DMG-' },
  CASH_TRANSFER: { prefix: 'CT-' },
  EXPENSE: { prefix: 'EXP-' },
  WITHDRAWAL: { prefix: 'WTH-' },
  INVESTMENT: { prefix: 'INV-' },
  ORDER: { prefix: 'ORD-', dated: true },
  WARRANTY_REQUEST: { prefix: 'WR-' },
  PARTNER: { prefix: 'PT-' },
  JOURNAL_ENTRY: { prefix: 'JV-' },
  OTHER_INCOME: { prefix: 'INC-' },
};

const DIGITS = 6;

/**
 * "PS-000123"; dated kinds add the business date: "ORD-20261203-000123".
 * Past 999999 the number just grows a digit.
 */
export function formatDocumentNumber(
  docType: DocumentType,
  value: number,
  date: Date,
  timeZone: string,
): string {
  const { prefix, dated } = DOCUMENT_FORMATS[docType];
  const padded = String(value).padStart(DIGITS, '0');
  if (!dated) return `${prefix}${padded}`;
  // en-CA writes dates as YYYY-MM-DD.
  const day = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(date)
    .replaceAll('-', '');
  return `${prefix}${day}-${padded}`;
}
