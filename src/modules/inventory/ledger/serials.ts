import { randomInt } from 'node:crypto';
import { SerialEventType, SerialStatus, StockReason } from '@prisma/client';

/** Letters, digits and - _ / . ; 3 to 100 of them once trimmed. */
const SERIAL = /^[A-Z0-9][A-Z0-9\-_/.]{1,98}[A-Z0-9]$/;

/** A serial number or IMEI as stored: trimmed and upper-case. */
export function normalizeSerial(value: string): string {
  return value.trim().toUpperCase();
}

/** Whether an already normalized serial may be stored. */
export function isValidSerial(serial: string): boolean {
  return SERIAL.test(serial);
}

export const SERIAL_RULE =
  'a serial number is 3 to 100 letters, digits and - _ / . (starting and ending with a letter or digit)';

/** A random 12-digit serial for pre-printed labels (never starts with 0). */
export function randomSerial(): string {
  let text = String(randomInt(1, 10));
  for (let i = 0; i < 11; i++) text += String(randomInt(0, 10));
  return text;
}

/** Reasons that bring units in. */
export const IN_REASONS: ReadonlySet<StockReason> = new Set([
  StockReason.OPENING,
  StockReason.PURCHASE,
  StockReason.SALE_RETURN,
  StockReason.TRANSFER_IN,
  StockReason.FOUND,
  StockReason.COUNT_CORRECTION,
  StockReason.PURCHASE_RETURN_UNDONE,
  StockReason.SALE_UNDONE,
  StockReason.TRADE_IN,
]);

/** Reasons that take units out. */
export const OUT_REASONS: ReadonlySet<StockReason> = new Set([
  StockReason.PURCHASE_RETURN,
  StockReason.SALE,
  StockReason.TRANSFER_OUT,
  StockReason.DAMAGE,
  StockReason.LOSS,
  StockReason.COUNT_CORRECTION,
  StockReason.PURCHASE_UNDONE,
  StockReason.TRADE_IN_UNDONE,
  StockReason.SALE_RETURN_UNDONE,
]);

/**
 * What a unit may be before it is received for each reason. A unit that
 * is not known yet may always be received, except as a sale return.
 */
export const RECEIVABLE: Partial<Record<StockReason, readonly SerialStatus[]>> =
  {
    [StockReason.PURCHASE]: [
      SerialStatus.GENERATED,
      SerialStatus.RETURNED_TO_SUPPLIER,
    ],
    [StockReason.OPENING]: [SerialStatus.GENERATED],
    [StockReason.FOUND]: [SerialStatus.GENERATED, SerialStatus.LOST],
    [StockReason.COUNT_CORRECTION]: [SerialStatus.GENERATED, SerialStatus.LOST],
    [StockReason.SALE_RETURN]: [SerialStatus.SOLD],
    [StockReason.PURCHASE_RETURN_UNDONE]: [SerialStatus.RETURNED_TO_SUPPLIER],
    [StockReason.SALE_UNDONE]: [SerialStatus.SOLD],
    [StockReason.TRADE_IN]: [
      SerialStatus.SOLD,
      SerialStatus.GENERATED,
      SerialStatus.RETURNED_TO_SUPPLIER,
    ],
  };

/** Reasons a serial unit may be received for even though it is new. */
export const NEW_UNIT_REASONS: ReadonlySet<StockReason> = new Set([
  StockReason.TRADE_IN,
  StockReason.PURCHASE,
  StockReason.OPENING,
  StockReason.FOUND,
  StockReason.COUNT_CORRECTION,
]);

/**
 * A unit's status once it leaves for each reason. Undoing a purchase makes
 * it a label waiting for goods again (Laravel "generated"), or returned to
 * the supplier if it was that before (the ledger looks it up). Undoing a
 * trade-in gives back the status the unit had before it.
 */
export const STATUS_AFTER_ISSUE: Partial<Record<StockReason, SerialStatus>> = {
  [StockReason.SALE]: SerialStatus.SOLD,
  [StockReason.PURCHASE_RETURN]: SerialStatus.RETURNED_TO_SUPPLIER,
  [StockReason.DAMAGE]: SerialStatus.DAMAGED,
  [StockReason.LOSS]: SerialStatus.LOST,
  [StockReason.COUNT_CORRECTION]: SerialStatus.LOST,
  [StockReason.PURCHASE_UNDONE]: SerialStatus.GENERATED,
  [StockReason.TRADE_IN_UNDONE]: SerialStatus.GENERATED,
  [StockReason.SALE_RETURN_UNDONE]: SerialStatus.SOLD,
};

/** The history entry a receipt writes. */
export const RECEIPT_EVENT: Partial<Record<StockReason, SerialEventType>> = {
  [StockReason.PURCHASE]: SerialEventType.PURCHASED,
  [StockReason.OPENING]: SerialEventType.OPENING,
  [StockReason.FOUND]: SerialEventType.FOUND,
  [StockReason.COUNT_CORRECTION]: SerialEventType.COUNT_CORRECTION,
  [StockReason.SALE_RETURN]: SerialEventType.SALE_RETURNED,
  [StockReason.PURCHASE_RETURN_UNDONE]: SerialEventType.PURCHASE_RETURN_UNDONE,
  [StockReason.SALE_UNDONE]: SerialEventType.SALE_UNDONE,
  [StockReason.TRADE_IN]: SerialEventType.TRADED_IN,
};

/** The history entry an issue writes. */
export const ISSUE_EVENT: Partial<Record<StockReason, SerialEventType>> = {
  [StockReason.SALE]: SerialEventType.SOLD,
  [StockReason.PURCHASE_RETURN]: SerialEventType.PURCHASE_RETURNED,
  [StockReason.DAMAGE]: SerialEventType.DAMAGED,
  [StockReason.LOSS]: SerialEventType.LOST,
  [StockReason.COUNT_CORRECTION]: SerialEventType.COUNT_CORRECTION,
  [StockReason.PURCHASE_UNDONE]: SerialEventType.PURCHASE_UNDONE,
  [StockReason.TRADE_IN_UNDONE]: SerialEventType.TRADE_IN_UNDONE,
  [StockReason.SALE_RETURN_UNDONE]: SerialEventType.SALE_RETURN_UNDONE,
};

/** Statuses read as words, for messages. */
export const STATUS_WORDS: Record<SerialStatus, string> = {
  GENERATED: 'a printed label not yet received',
  IN_STOCK: 'in stock',
  SOLD: 'sold',
  RETURNED_TO_SUPPLIER: 'returned to the supplier',
  DAMAGED: 'damaged',
  LOST: 'lost',
};
