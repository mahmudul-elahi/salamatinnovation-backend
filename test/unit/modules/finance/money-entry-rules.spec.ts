import { MoneyEntryKind } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { describe, expect, it } from 'vitest';
import {
  type AccountRef,
  checkBalanced,
  type DraftLine,
} from '../../../../src/modules/accounting/ledger/posting-rules.js';
import {
  cashTransferLines,
  expensePaymentLines,
  moneyEntryLines,
} from '../../../../src/modules/finance/money-entry-rules.js';
import { totalsOf } from '../../../../src/modules/finance/services/directors.service.js';

const CATEGORY: AccountRef = { accountId: 'category' };
const DIRECTOR: AccountRef = { accountId: 'director' };
const CASH: AccountRef = { accountId: 'cash' };
const AMOUNT = new Decimal(100);

/** "Dr PAYABLES (contact-1)" per line. */
const show = (lines: DraftLine[]) =>
  lines.map((l) => {
    const name = 'system' in l.account ? l.account.system : l.account.accountId;
    const tag = l.contactId ?? l.paymentMethodId;
    return `${l.debit.gt(0) ? 'Dr' : 'Cr'} ${name}${tag ? ` (${tag})` : ''}`;
  });

describe('moneyEntryLines', () => {
  const cases: {
    name: string;
    kind: MoneyEntryKind;
    account: AccountRef;
    money: AccountRef | null;
    contactId?: string;
    lines: string[];
  }[] = [
    {
      name: 'an expense paid now',
      kind: 'EXPENSE',
      account: CATEGORY,
      money: CASH,
      lines: ['Dr category', 'Cr cash (method-1)'],
    },
    {
      name: "an expense paid from a director's method: a deposit of theirs",
      kind: 'EXPENSE',
      account: CATEGORY,
      money: DIRECTOR,
      lines: ['Dr category', 'Cr director (method-1)'],
    },
    {
      name: 'a due expense without a supplier',
      kind: 'EXPENSE',
      account: CATEGORY,
      money: null,
      lines: ['Dr category', 'Cr EXPENSES_PAYABLE'],
    },
    {
      name: 'a due expense of a supplier',
      kind: 'EXPENSE',
      account: CATEGORY,
      money: null,
      contactId: 'contact-1',
      lines: ['Dr category', 'Cr PAYABLES (contact-1)'],
    },
    {
      name: 'income received now',
      kind: 'INCOME',
      account: CATEGORY,
      money: CASH,
      lines: ['Dr cash (method-1)', 'Cr category'],
    },
    {
      name: 'income a customer owes',
      kind: 'INCOME',
      account: CATEGORY,
      money: null,
      contactId: 'contact-1',
      lines: ['Dr RECEIVABLES (contact-1)', 'Cr category'],
    },
    {
      name: 'a director deposit',
      kind: 'DIRECTOR_DEPOSIT',
      account: DIRECTOR,
      money: CASH,
      lines: ['Dr cash (method-1)', 'Cr director'],
    },
    {
      name: 'a director withdrawal',
      kind: 'DIRECTOR_WITHDRAWAL',
      account: DIRECTOR,
      money: CASH,
      lines: ['Dr director', 'Cr cash (method-1)'],
    },
  ];

  it.each(cases)(
    'posts $name',
    ({ kind, account, money, contactId, lines }) => {
      const result = moneyEntryLines({
        kind,
        account,
        money,
        paymentMethodId: money ? 'method-1' : null,
        contactId: contactId ?? null,
        amount: AMOUNT,
      });
      expect(show(result)).toEqual(lines);
      expect(() => checkBalanced(result)).not.toThrow();
    },
  );

  it.each(['INCOME', 'DIRECTOR_DEPOSIT', 'DIRECTOR_WITHDRAWAL'] as const)(
    'refuses a %s with neither money nor someone who owes it',
    (kind) => {
      expect(() =>
        moneyEntryLines({
          kind,
          account: DIRECTOR,
          money: null,
          paymentMethodId: null,
          contactId: null,
          amount: AMOUNT,
        }),
      ).toThrow();
    },
  );
});

it('clears Expenses payable when a due expense is paid', () => {
  expect(show(expensePaymentLines(CASH, 'method-1', AMOUNT))).toEqual([
    'Dr EXPENSES_PAYABLE',
    'Cr cash (method-1)',
  ]);
});

it('balances a cash transfer in each branch on its own', () => {
  const { sent, received } = cashTransferLines(
    AMOUNT,
    { money: CASH, paymentMethodId: 'from' },
    { money: CASH, paymentMethodId: 'to' },
  );
  expect(show(sent)).toEqual(['Dr BRANCH_TRANSFERS', 'Cr cash (from)']);
  expect(show(received)).toEqual(['Dr cash (to)', 'Cr BRANCH_TRANSFERS']);
  expect(() => checkBalanced(sent)).not.toThrow();
  expect(() => checkBalanced(received)).not.toThrow();
});

describe('totalsOf', () => {
  it.each([
    [[], '0.00', '0.00', '0.00'],
    [
      [
        { deposit: '50000.0000', withdraw: '20000.5000' },
        { deposit: '0', withdraw: '40000' },
      ],
      '50000.00',
      '60000.50',
      '-10000.50',
    ],
  ])(
    'gives deposits - withdrawals over the branches',
    (sums, totalDeposit, totalWithdraw, balance) => {
      expect(totalsOf(sums)).toEqual({ totalDeposit, totalWithdraw, balance });
    },
  );
});
