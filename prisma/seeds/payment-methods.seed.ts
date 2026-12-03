import { PaymentMethodType, type PrismaClient } from '@prisma/client';

/**
 * "Cash", which every till needs (Laravel lists it first and always). Made
 * once; after that it is the administrators' to rename or deactivate.
 */
export async function seedCashPaymentMethod(prisma: PrismaClient) {
  const existing = await prisma.paymentMethod.count({
    where: { type: PaymentMethodType.CASH },
  });
  if (existing > 0) return;
  await prisma.paymentMethod.create({
    data: { name: 'Cash', type: PaymentMethodType.CASH },
  });
  console.log('[SEED] Payment method "Cash" created.');
}
