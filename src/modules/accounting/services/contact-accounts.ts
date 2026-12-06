import { PaymentDirection, type Prisma, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';

type Tx = Prisma.TransactionClient;

/**
 * Serialises everything that moves a contact's money in a branch (payments,
 * advances, voids, and later sales and purchases with payments), so two of
 * them never spend the same advance. Held until the transaction ends.
 */
export async function lockContact(
  tx: Tx,
  contactId: string,
  branchId: string,
): Promise<void> {
  const key = `contact-ledger:${contactId}:${branchId}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))::text`;
}

/**
 * The contact's unused advance in the branch: received from a customer
 * (IN), or paid to a supplier (OUT). Never below 0.
 */
export async function advanceBalance(
  tx: Tx,
  contactId: string,
  branchId: string,
  direction: PaymentDirection,
): Promise<Decimal> {
  const key =
    direction === PaymentDirection.IN
      ? SystemAccount.CUSTOMER_ADVANCES
      : SystemAccount.SUPPLIER_ADVANCES;
  // Customer advances are a liability (credit balance), supplier advances
  // an asset (debit balance).
  const sign = direction === PaymentDirection.IN ? -1 : 1;
  const [row] = await tx.$queryRaw<{ balance: string }[]>`
    SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS balance
    FROM journal_lines l
    JOIN accounts a ON a.id = l."accountId"
    WHERE a."systemKey" = ${key}::"SystemAccount"
      AND l."contactId" = ${contactId}
      AND l."branchId" = ${branchId}`;
  return Decimal.max(0, new Decimal(row.balance).times(sign));
}
