import { PaymentDirection, PaymentKind } from '@prisma/client';

/**
 * What caused a journal entry (JournalEntry.sourceType). Ledgers show the
 * label; the Laravel ledger type is given for each. Later steps add theirs
 * (SALE, PURCHASE, EXPENSE…) here.
 */
export const JournalSource = {
  /** Laravel payment_received. */
  PaymentReceived: 'PAYMENT_RECEIVED',
  /** Laravel payment_sent. */
  PaymentSent: 'PAYMENT_SENT',
  /** Laravel advance_received. */
  AdvanceReceived: 'ADVANCE_RECEIVED',
  /** Laravel advance_sent. */
  AdvanceSent: 'ADVANCE_SENT',
  /** A voided payment taken back out. */
  PaymentVoid: 'PAYMENT_VOID',
  Manual: 'MANUAL',
  ManualReversal: 'MANUAL_REVERSAL',
  Expense: 'EXPENSE',
  /** Money paid later for a due expense without a supplier. */
  ExpensePayment: 'EXPENSE_PAYMENT',
  ExpensePaymentVoid: 'EXPENSE_PAYMENT_VOID',
  OtherIncome: 'OTHER_INCOME',
  DirectorDeposit: 'DIRECTOR_DEPOSIT',
  DirectorWithdrawal: 'DIRECTOR_WITHDRAWAL',
  /** The old entry of an expense, income, deposit or withdrawal that was edited or deleted. */
  MoneyEntryReversal: 'MONEY_ENTRY_REVERSAL',
  CashTransferOut: 'CASH_TRANSFER_OUT',
  CashTransferIn: 'CASH_TRANSFER_IN',
  Purchase: 'PURCHASE',
  /** The old entry of a purchase that was edited or deleted. */
  PurchaseReversal: 'PURCHASE_REVERSAL',
  PurchaseReturn: 'PURCHASE_RETURN',
  PurchaseReturnReversal: 'PURCHASE_RETURN_REVERSAL',
  /** Money a supplier gave back for returned goods. */
  PurchaseRefund: 'PURCHASE_REFUND',
  PurchaseRefundVoid: 'PURCHASE_REFUND_VOID',
  Sale: 'SALE',
  /** The old entry of a sale that was edited or deleted. */
  SaleReversal: 'SALE_REVERSAL',
  /** What a back-ordered item cost, once it was bought. */
  SaleCost: 'SALE_COST',
  SaleReturn: 'SALE_RETURN',
  SaleReturnReversal: 'SALE_RETURN_REVERSAL',
  /** Money given back to a customer for a return. */
  SaleRefund: 'SALE_REFUND',
  SaleRefundVoid: 'SALE_REFUND_VOID',
  BankDeposit: 'BANK_DEPOSIT',
  BankWithdrawal: 'BANK_WITHDRAWAL',
  BankTransfer: 'BANK_TRANSFER',
  /** The old entry of a bank record that was edited or deleted. */
  BankRecordReversal: 'BANK_RECORD_REVERSAL',
  /** What an approved payrun costs a branch. */
  Payrun: 'PAYRUN',
  PayrunReversal: 'PAYRUN_REVERSAL',
  SalaryPayment: 'SALARY_PAYMENT',
  SalaryPaymentVoid: 'SALARY_PAYMENT_VOID',
} as const;

export type JournalSourceType =
  (typeof JournalSource)[keyof typeof JournalSource];

export const SOURCE_LABELS: Record<string, string> = {
  PAYMENT_RECEIVED: 'Payment received',
  PAYMENT_SENT: 'Payment sent',
  ADVANCE_RECEIVED: 'Advance received',
  ADVANCE_SENT: 'Advance sent',
  PAYMENT_VOID: 'Payment voided',
  MANUAL: 'Journal entry',
  MANUAL_REVERSAL: 'Journal entry reversed',
  EXPENSE: 'Expense',
  EXPENSE_PAYMENT: 'Expense paid',
  EXPENSE_PAYMENT_VOID: 'Expense payment voided',
  OTHER_INCOME: 'Other income',
  DIRECTOR_DEPOSIT: 'Director deposit',
  DIRECTOR_WITHDRAWAL: 'Director withdrawal',
  MONEY_ENTRY_REVERSAL: 'Entry changed or deleted',
  CASH_TRANSFER_OUT: 'Cash transfer sent',
  CASH_TRANSFER_IN: 'Cash transfer received',
  PURCHASE: 'Purchase',
  PURCHASE_REVERSAL: 'Purchase changed or deleted',
  PURCHASE_RETURN: 'Purchase return',
  PURCHASE_RETURN_REVERSAL: 'Purchase return changed or deleted',
  PURCHASE_REFUND: 'Refund from supplier',
  PURCHASE_REFUND_VOID: 'Supplier refund voided',
  SALE: 'Sale',
  SALE_REVERSAL: 'Sale changed or deleted',
  SALE_COST: 'Cost of a back-ordered sale',
  SALE_RETURN: 'Sale return',
  SALE_RETURN_REVERSAL: 'Sale return changed or deleted',
  SALE_REFUND: 'Refund to customer',
  SALE_REFUND_VOID: 'Customer refund voided',
  BANK_DEPOSIT: 'Bank deposit',
  BANK_WITHDRAWAL: 'Bank withdrawal',
  BANK_TRANSFER: 'Bank transfer',
  BANK_RECORD_REVERSAL: 'Bank record changed or deleted',
  PAYRUN: 'Salaries of a payrun',
  PAYRUN_REVERSAL: 'Payrun reopened',
  SALARY_PAYMENT: 'Salaries paid',
  SALARY_PAYMENT_VOID: 'Salary payment voided',
};

export const sourceLabel = (type: string): string =>
  SOURCE_LABELS[type] ?? type;

/** The entry type of a payment. */
export function paymentSource(
  kind: PaymentKind,
  direction: PaymentDirection,
): JournalSourceType {
  if (kind === PaymentKind.ADVANCE) {
    return direction === PaymentDirection.IN
      ? JournalSource.AdvanceReceived
      : JournalSource.AdvanceSent;
  }
  return direction === PaymentDirection.IN
    ? JournalSource.PaymentReceived
    : JournalSource.PaymentSent;
}
