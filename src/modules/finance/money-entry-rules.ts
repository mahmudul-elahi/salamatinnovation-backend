import { DocumentType, MoneyEntryKind, SystemAccount } from '@prisma/client';
import type { Decimal } from 'decimal.js';
import { JournalSource } from '../accounting/ledger/journal-sources.js';
import {
  type AccountRef,
  credit,
  debit,
  type DraftLine,
} from '../accounting/ledger/posting-rules.js';

export interface MoneyEntryKindRule {
  docType: DocumentType;
  source: string;
  /** For messages: "Expense not found." */
  label: string;
  /** Money goes out (expense, withdrawal) rather than in. */
  out: boolean;
}

export const KIND_RULES: Record<MoneyEntryKind, MoneyEntryKindRule> = {
  EXPENSE: {
    docType: DocumentType.EXPENSE,
    source: JournalSource.Expense,
    label: 'Expense',
    out: true,
  },
  INCOME: {
    docType: DocumentType.OTHER_INCOME,
    source: JournalSource.OtherIncome,
    label: 'Income',
    out: false,
  },
  DIRECTOR_DEPOSIT: {
    docType: DocumentType.INVESTMENT,
    source: JournalSource.DirectorDeposit,
    label: 'Deposit',
    out: false,
  },
  DIRECTOR_WITHDRAWAL: {
    docType: DocumentType.WITHDRAWAL,
    source: JournalSource.DirectorWithdrawal,
    label: 'Withdrawal',
    out: true,
  },
};

/** Kinds that have a category and can be left due. */
export type CategoryKind = 'EXPENSE' | 'INCOME';
export type DirectorKind = 'DIRECTOR_DEPOSIT' | 'DIRECTOR_WITHDRAWAL';

export interface MoneyEntryPosting {
  kind: MoneyEntryKind;
  /** The category, or the director's current account. */
  account: AccountRef;
  /** Where the money is (a director's method gives the director's account); null while due. */
  money: AccountRef | null;
  paymentMethodId: string | null;
  contactId: string | null;
  amount: Decimal;
}

/**
 * The lines of a money entry.
 * Out (expense, withdrawal): Dr category or director / Cr money.
 * In (income, deposit): Dr money / Cr category or director.
 * Left due, the money side is what we owe the supplier (Payables), or
 * Expenses payable without one; or what the customer owes (Receivables).
 * An expense paid from a director's own method credits the director:
 * Laravel's automatic deposit.
 */
export function moneyEntryLines(p: MoneyEntryPosting): DraftLine[] {
  const { out } = KIND_RULES[p.kind];
  const other = otherSide(p);
  return out
    ? [debit(p.account, p.amount), credit(other.account, p.amount, other.extra)]
    : [
        debit(other.account, p.amount, other.extra),
        credit(p.account, p.amount),
      ];
}

function otherSide(p: MoneyEntryPosting): {
  account: AccountRef;
  extra: Partial<DraftLine>;
} {
  if (p.money) {
    return { account: p.money, extra: { paymentMethodId: p.paymentMethodId } };
  }
  if (p.kind === MoneyEntryKind.EXPENSE) {
    return p.contactId
      ? {
          account: { system: SystemAccount.PAYABLES },
          extra: { contactId: p.contactId },
        }
      : { account: { system: SystemAccount.EXPENSES_PAYABLE }, extra: {} };
  }
  if (p.kind === MoneyEntryKind.INCOME && p.contactId) {
    return {
      account: { system: SystemAccount.RECEIVABLES },
      extra: { contactId: p.contactId },
    };
  }
  throw new Error(`A ${p.kind} without money needs someone who owes it.`);
}

/** Paying a due expense that has no supplier. */
export const expensePaymentLines = (
  money: AccountRef,
  paymentMethodId: string,
  amount: Decimal,
): DraftLine[] => [
  debit({ system: SystemAccount.EXPENSES_PAYABLE }, amount),
  credit(money, amount, { paymentMethodId }),
];

/**
 * A cash transfer is one entry in each branch, so each branch's books
 * balance on their own; Transfers between branches nets to 0 over both.
 */
export function cashTransferLines(
  amount: Decimal,
  from: { money: AccountRef; paymentMethodId: string },
  to: { money: AccountRef; paymentMethodId: string },
): { sent: DraftLine[]; received: DraftLine[] } {
  const transit: AccountRef = { system: SystemAccount.BRANCH_TRANSFERS };
  return {
    sent: [
      debit(transit, amount),
      credit(from.money, amount, { paymentMethodId: from.paymentMethodId }),
    ],
    received: [
      debit(to.money, amount, { paymentMethodId: to.paymentMethodId }),
      credit(transit, amount),
    ],
  };
}
