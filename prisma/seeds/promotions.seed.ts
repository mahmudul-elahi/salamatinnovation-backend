import {
  DeviceCondition,
  DiscountType,
  OfferType,
  type PrismaClient,
  SalesChannel,
  SerialStatus,
} from '@prisma/client';

const DAY = 24 * 60 * 60 * 1000;

const TIERS = [
  { name: 'Silver', minPoints: 100, benefits: ['Early access to flash sales'] },
  {
    name: 'Gold',
    minPoints: 500,
    benefits: ['Early access to flash sales', 'Free delivery in Dhaka'],
  },
  {
    name: 'Platinum',
    minPoints: 2000,
    benefits: ['Free delivery everywhere', 'Priority service'],
  },
];

const BANKS: [string, string, [number, string][]][] = [
  [
    'City Bank',
    'city',
    [
      [3, '0'],
      [6, '3.5'],
      [12, '7.5'],
    ],
  ],
  [
    'BRAC Bank',
    'brac',
    [
      [3, '0'],
      [6, '4'],
      [12, '8'],
      [24, '14'],
    ],
  ],
];

/**
 * Elite tiers, EMI banks, a coupon, an offer, a used phone for sale and a
 * device a customer offers us. Each part is skipped once its table has rows.
 */
export async function seedPromotions(prisma: PrismaClient): Promise<void> {
  console.log('[SEED] Seeding demo promotions...');
  if ((await prisma.eliteTier.count()) === 0) {
    await prisma.eliteTier.createMany({ data: TIERS });
  }
  if ((await prisma.emiBank.count()) === 0) {
    for (const [name, gatewayKey, tenures] of BANKS) {
      await prisma.emiBank.create({
        data: {
          name,
          gatewayKey,
          tenures: {
            create: tenures.map(([months, chargeRate]) => ({
              months,
              chargeRate,
            })),
          },
        },
      });
    }
  }
  const today = new Date(new Date().toISOString().slice(0, 10));
  if ((await prisma.coupon.count()) === 0) {
    await prisma.coupon.create({
      data: {
        code: 'WELCOME5',
        discountType: DiscountType.PERCENT,
        discountValue: 5,
        minPurchase: 1000,
        startDate: today,
        endDate: new Date(today.getTime() + 365 * DAY),
        isPublic: true,
        channels: [SalesChannel.ONLINE, SalesChannel.POS],
      },
    });
  }
  const charger = await prisma.productVariant.findFirst({
    where: {
      product: { slug: 'anker-20w-usb-c-charger' },
      price: { isNot: null },
    },
    orderBy: { sku: 'asc' },
  });
  if (charger && (await prisma.offer.count()) === 0) {
    await prisma.offer.create({
      data: {
        title: 'Charger week',
        slug: 'charger-week',
        type: OfferType.FLASH_SALE,
        startsAt: today,
        endsAt: new Date(today.getTime() + 7 * DAY),
        items: {
          create: {
            variantId: charger.id,
            discountType: DiscountType.PERCENT,
            discountAmount: 10,
          },
        },
      },
    });
  }
  await seedDevices(prisma);
}

async function seedDevices(prisma: PrismaClient): Promise<void> {
  if ((await prisma.preOwned.count()) === 0) {
    const condition = await prisma.attribute.upsert({
      where: { name: 'Condition' },
      update: {},
      create: {
        name: 'Condition',
        values: {
          create: ['Like new', 'Good', 'Fair'].map((value, i) => ({
            value,
            sortOrder: i + 1,
          })),
        },
      },
      include: { values: { orderBy: { sortOrder: 'asc' } } },
    });
    const unit = await prisma.serialUnit.findFirst({
      where: {
        status: SerialStatus.IN_STOCK,
        variant: { product: { slug: 'iphone-15' } },
      },
      orderBy: { serial: 'desc' },
    });
    if (unit && condition.values[0]) {
      await prisma.preOwned.create({
        data: {
          serialUnitId: unit.id,
          price: 78000,
          discountType: DiscountType.FIXED,
          discountValue: 3000,
          purchasePoint: 50,
          batteryHealth: '91%',
          hasBox: true,
          attributes: { create: { attributeValueId: condition.values[0].id } },
        },
      });
    }
  }
  const account = await prisma.customerAccount.findUnique({
    where: { phone: '+8801700000025' },
  });
  const category = await prisma.category.findUnique({
    where: { slug: 'smartphones' },
  });
  if (account && category && (await prisma.sellRequest.count()) === 0) {
    await prisma.sellRequest.create({
      data: {
        accountId: account.id,
        contactId: account.contactId,
        phone: account.phone!,
        title: 'Galaxy S22, 128 GB, well kept',
        categoryId: category.id,
        model: 'Galaxy S22',
        condition: DeviceCondition.GOOD,
        ram: '8GB',
        storage: '128GB',
        askingPrice: 32000,
        isNegotiable: true,
        features: [{ name: 'Battery', value: '86%' }],
      },
    });
  }
}
