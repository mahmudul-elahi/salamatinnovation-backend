import { NotFoundException } from '@nestjs/common';
import { AccountType, type Prisma, SystemAccount } from '@prisma/client';

type Db = Prisma.TransactionClient;

export interface SystemAccountDefinition {
  key: SystemAccount;
  code: string;
  name: string;
  type: AccountType;
  /** Holds other accounts (payment methods, directors, categories). */
  isGroup: boolean;
}

/** The accounts the app needs, made on start-up if missing. */
export const SYSTEM_ACCOUNTS: SystemAccountDefinition[] = [
  {
    key: SystemAccount.PAYMENT_METHODS,
    code: '1100',
    name: 'Payment methods',
    type: AccountType.ASSET,
    isGroup: true,
  },
  {
    key: SystemAccount.RECEIVABLES,
    code: '1200',
    name: 'Accounts receivable',
    type: AccountType.ASSET,
    isGroup: false,
  },
  {
    key: SystemAccount.SUPPLIER_ADVANCES,
    code: '1300',
    name: 'Advances to suppliers',
    type: AccountType.ASSET,
    isGroup: false,
  },
  {
    key: SystemAccount.INVENTORY,
    code: '1400',
    name: 'Inventory',
    type: AccountType.ASSET,
    isGroup: false,
  },
  {
    key: SystemAccount.BRANCH_TRANSFERS,
    code: '1500',
    name: 'Transfers between branches',
    type: AccountType.ASSET,
    isGroup: false,
  },
  {
    key: SystemAccount.PAYABLES,
    code: '2100',
    name: 'Accounts payable',
    type: AccountType.LIABILITY,
    isGroup: false,
  },
  {
    key: SystemAccount.CUSTOMER_ADVANCES,
    code: '2200',
    name: 'Customer advances',
    type: AccountType.LIABILITY,
    isGroup: false,
  },
  {
    key: SystemAccount.EXPENSES_PAYABLE,
    code: '2300',
    name: 'Expenses payable',
    type: AccountType.LIABILITY,
    isGroup: false,
  },
  {
    key: SystemAccount.SALARIES_PAYABLE,
    code: '2400',
    name: 'Salaries payable',
    type: AccountType.LIABILITY,
    isGroup: false,
  },
  {
    key: SystemAccount.VAT_PAYABLE,
    code: '2500',
    name: 'VAT payable',
    type: AccountType.LIABILITY,
    isGroup: false,
  },
  {
    key: SystemAccount.DIRECTORS,
    code: '3100',
    name: "Directors' current accounts",
    type: AccountType.EQUITY,
    isGroup: true,
  },
  {
    key: SystemAccount.OPENING_BALANCES,
    code: '3900',
    name: 'Opening balances',
    type: AccountType.EQUITY,
    isGroup: false,
  },
  {
    key: SystemAccount.SALES,
    code: '4100',
    name: 'Sales',
    type: AccountType.INCOME,
    isGroup: false,
  },
  {
    key: SystemAccount.SALES_RETURNS,
    code: '4200',
    name: 'Sales returns',
    type: AccountType.INCOME,
    isGroup: false,
  },
  {
    key: SystemAccount.OTHER_INCOME,
    code: '4900',
    name: 'Other income',
    type: AccountType.INCOME,
    isGroup: true,
  },
  {
    key: SystemAccount.COST_OF_GOODS_SOLD,
    code: '5100',
    name: 'Cost of goods sold',
    type: AccountType.EXPENSE,
    isGroup: false,
  },
  {
    key: SystemAccount.SALARIES,
    code: '5200',
    name: 'Salaries',
    type: AccountType.EXPENSE,
    isGroup: false,
  },
  {
    key: SystemAccount.EXPENSES,
    code: '5900',
    name: 'Expenses',
    type: AccountType.EXPENSE,
    isGroup: true,
  },
];

/** Assets and expenses grow with debits; the rest with credits. */
export const isDebitNormal = (type: AccountType): boolean =>
  type === AccountType.ASSET || type === AccountType.EXPENSE;

/** Makes the system accounts that are missing; safe to run any time. */
export async function ensureSystemAccounts(db: Db): Promise<void> {
  await db.account.createMany({
    data: SYSTEM_ACCOUNTS.map((a) => ({
      code: a.code,
      name: a.name,
      type: a.type,
      systemKey: a.key,
      isGroup: a.isGroup,
      isSystem: true,
    })),
    skipDuplicates: true,
  });
}

export async function systemAccountId(
  db: Db,
  key: SystemAccount,
): Promise<string> {
  let row = await db.account.findUnique({
    where: { systemKey: key },
    select: { id: true },
  });
  if (!row) {
    await ensureSystemAccounts(db);
    row = await db.account.findUnique({
      where: { systemKey: key },
      select: { id: true },
    });
  }
  if (!row) throw new Error(`System account ${key} is missing`);
  return row.id;
}

/**
 * The next free code under a system group ("5900-0004"). The group row
 * stays locked until the transaction ends, so codes are never given twice
 * and checks made after this call (a category's name) hold.
 */
export async function nextChild(
  db: Db,
  group: SystemAccount,
): Promise<{ parentId: string; code: string }> {
  const parentId = await systemAccountId(db, group);
  const [parent] = await db.$queryRaw<{ code: string }[]>`
    SELECT code FROM accounts WHERE id = ${parentId} FOR UPDATE`;
  const [{ last }] = await db.$queryRaw<{ last: number }[]>`
    SELECT COALESCE(MAX(split_part(code, '-', 2)::int), 0)::int AS last
    FROM accounts WHERE "parentId" = ${parentId}`;
  return {
    parentId,
    code: `${parent.code}-${String(last + 1).padStart(4, '0')}`,
  };
}

/**
 * A child of a system group, made the first time it is needed: the group
 * row is locked while the next code ("1100-0003") is picked, so two
 * requests never make the same account or code.
 */
async function ensureChild(
  db: Db,
  group: SystemAccount,
  find: Prisma.AccountWhereUniqueInput,
  make: (code: string, parentId: string) => Prisma.AccountUncheckedCreateInput,
): Promise<string> {
  const found = await db.account.findUnique({
    where: find,
    select: { id: true },
  });
  if (found) return found.id;
  const { parentId, code } = await nextChild(db, group);
  const again = await db.account.findUnique({
    where: find,
    select: { id: true },
  });
  if (again) return again.id;
  const created = await db.account.create({
    data: make(code, parentId),
    select: { id: true },
  });
  return created.id;
}

/** Keeps a generated account's name in step with what it belongs to. */
async function syncName(db: Db, id: string, name: string): Promise<string> {
  await db.account.updateMany({
    where: { id, NOT: { name } },
    data: { name },
  });
  return id;
}

/**
 * The account that holds the money of a payment method; its name follows
 * the method's.
 */
export async function paymentMethodAccountId(
  db: Db,
  paymentMethodId: string,
): Promise<string> {
  const method = await db.paymentMethod.findUnique({
    where: { id: paymentMethodId },
    select: { name: true },
  });
  if (!method) throw new NotFoundException('Payment method not found.');
  const id = await ensureChild(
    db,
    SystemAccount.PAYMENT_METHODS,
    { paymentMethodId },
    (code, parentId) => ({
      code,
      name: method.name,
      type: AccountType.ASSET,
      parentId,
      paymentMethodId,
      isSystem: true,
    }),
  );
  return syncName(db, id, method.name);
}

/** A director's current account (equity); its name follows the director's. */
export async function directorAccountId(
  db: Db,
  directorId: string,
): Promise<string> {
  const director = await db.user.findUnique({
    where: { id: directorId },
    select: { name: true },
  });
  if (!director) throw new NotFoundException('Director not found.');
  const name = `${director.name} (director)`;
  const id = await ensureChild(
    db,
    SystemAccount.DIRECTORS,
    { directorId },
    (code, parentId) => ({
      code,
      name,
      type: AccountType.EQUITY,
      parentId,
      directorId,
      isSystem: true,
    }),
  );
  return syncName(db, id, name);
}
