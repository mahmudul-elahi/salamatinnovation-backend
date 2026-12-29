import { BadRequestException } from '@nestjs/common';
import { PaymentDirection, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { sum } from './allocation.js';

/** An account by what it is (system account) or by id. */
export type AccountRef = { system: SystemAccount } | { accountId: string };

/** A journal line before the accounts are looked up. */
export interface DraftLine {
  account: AccountRef;
  contactId?: string | null;
  paymentMethodId?: string | null;
  description?: string | null;
  debit: Decimal;
  credit: Decimal;
}

/** The four accounts that hold customer and supplier balances. */
export const CONTACT_ACCOUNTS = [
  SystemAccount.RECEIVABLES,
  SystemAccount.CUSTOMER_ADVANCES,
  SystemAccount.PAYABLES,
  SystemAccount.SUPPLIER_ADVANCES,
] as const;

export const isContactAccount = (key: SystemAccount | null): boolean =>
  key !== null && (CONTACT_ACCOUNTS as readonly SystemAccount[]).includes(key);

/** Money posts 4 decimals at most. */
const SCALE = 4;

export const debit = (
  account: AccountRef,
  amount: Decimal,
  extra: Partial<DraftLine> = {},
): DraftLine => ({ account, debit: amount, credit: new Decimal(0), ...extra });
export const credit = (
  account: AccountRef,
  amount: Decimal,
  extra: Partial<DraftLine> = {},
): DraftLine => ({ account, debit: new Decimal(0), credit: amount, ...extra });

export interface PaymentPosting {
  direction: PaymentDirection;
  contactId: string;
  /**
   * Where the money is: the payment method's account, or the director's
   * account for a director-owned method; null when no money moved (an
   * advance brought in from before: Opening balances instead).
   */
  money: AccountRef | null;
  paymentMethodId: string | null;
  amount: Decimal;
  /** Put towards documents (advance used + new money). */
  settled: Decimal;
  advanceUsed: Decimal;
  advanceCreated: Decimal;
}

/**
 * A payment's lines.
 * Received: Dr money (amount), Dr Customer advances (advance used) /
 * Cr Receivables (settled), Cr Customer advances (new advance).
 * Sent: Dr Payables (settled), Dr Supplier advances (new advance) /
 * Cr Supplier advances (advance used), Cr money (amount).
 */
export function paymentLines(p: PaymentPosting): DraftLine[] {
  if (!p.amount.plus(p.advanceUsed).eq(p.settled.plus(p.advanceCreated))) {
    throw new Error(
      'Payment does not balance: amount + advance used must equal settled + new advance.',
    );
  }
  const contact = { contactId: p.contactId };
  const money = p.money ?? { system: SystemAccount.OPENING_BALANCES };
  const moneyExtra = { paymentMethodId: p.money ? p.paymentMethodId : null };
  const lines =
    p.direction === PaymentDirection.IN
      ? [
          debit(money, p.amount, moneyExtra),
          debit(
            { system: SystemAccount.CUSTOMER_ADVANCES },
            p.advanceUsed,
            contact,
          ),
          credit({ system: SystemAccount.RECEIVABLES }, p.settled, contact),
          credit(
            { system: SystemAccount.CUSTOMER_ADVANCES },
            p.advanceCreated,
            contact,
          ),
        ]
      : [
          debit({ system: SystemAccount.PAYABLES }, p.settled, contact),
          debit(
            { system: SystemAccount.SUPPLIER_ADVANCES },
            p.advanceCreated,
            contact,
          ),
          credit(
            { system: SystemAccount.SUPPLIER_ADVANCES },
            p.advanceUsed,
            contact,
          ),
          credit(money, p.amount, moneyExtra),
        ];
  return lines.filter((line) => line.debit.gt(0) || line.credit.gt(0));
}

/** The lines that cancel these: every debit becomes a credit and back. */
export function reversalLines<T extends { debit: Decimal; credit: Decimal }>(
  lines: T[],
): T[] {
  return lines.map((line) => ({
    ...line,
    debit: line.credit,
    credit: line.debit,
  }));
}

/**
 * Throws unless the lines make an entry: at least two, each a debit or a
 * credit above 0 (never both) with at most 4 decimals, and debits equal to
 * credits.
 */
export function checkBalanced(
  lines: { debit: Decimal; credit: Decimal }[],
): void {
  if (lines.length < 2) {
    throw new BadRequestException('An entry needs at least two lines.');
  }
  for (const [index, line] of lines.entries()) {
    const label = `Line ${index + 1}`;
    if (line.debit.isNegative() || line.credit.isNegative()) {
      throw new BadRequestException(`${label}: amounts cannot be negative.`);
    }
    if (line.debit.gt(0) === line.credit.gt(0)) {
      throw new BadRequestException(
        `${label}: give a debit or a credit above 0, not both.`,
      );
    }
    if (
      line.debit.decimalPlaces() > SCALE ||
      line.credit.decimalPlaces() > SCALE
    ) {
      throw new BadRequestException(
        `${label}: amounts have at most ${SCALE} decimals.`,
      );
    }
  }
  const debits = sum(lines.map((l) => l.debit));
  const credits = sum(lines.map((l) => l.credit));
  if (!debits.eq(credits)) {
    throw new BadRequestException(
      `Debits (${debits.toFixed(2)}) and credits (${credits.toFixed(2)}) must be equal.`,
    );
  }
}
