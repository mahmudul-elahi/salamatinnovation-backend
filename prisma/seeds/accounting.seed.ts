import type { PrismaClient } from '@prisma/client';
import {
  ensureSystemAccounts,
  paymentMethodAccountId,
} from '../../src/modules/accounting/ledger/chart.js';

/**
 * The chart of accounts: the system accounts and one account per payment
 * method. Production needs it too; the app also does this on start-up.
 */
export async function seedChartOfAccounts(prisma: PrismaClient): Promise<void> {
  console.log('[SEED] Preparing the chart of accounts...');
  await ensureSystemAccounts(prisma);
  const methods = await prisma.paymentMethod.findMany({
    where: { account: null },
    select: { id: true },
  });
  for (const method of methods) {
    await prisma.$transaction((tx) => paymentMethodAccountId(tx, method.id));
  }
}
