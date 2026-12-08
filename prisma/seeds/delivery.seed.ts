import {
  CourierProvider,
  type PrismaClient,
  ShipmentEventSource,
  ShipmentState,
} from '@prisma/client';

const RESULTS = [
  ['Shop Visit', 'green'],
  ['Follow Up', 'orange'],
  ['Waiting', 'blue'],
  ['Not Interested', 'red'],
] as const;

/** The results a telesales call can have; production starts with them too. */
export async function seedTelesaleResults(prisma: PrismaClient): Promise<void> {
  if ((await prisma.telesaleResult.count()) > 0) return;
  await prisma.telesaleResult.createMany({
    data: RESULTS.map(([name, color], i) => ({
      name,
      color,
      sortOrder: i + 1,
    })),
  });
}

const HOUR_MS = 3_600_000;

/**
 * Demo parcels (one per courier, the first for a sale), a fraud check and
 * telesales calls. Each part is skipped once its table has rows.
 */
export async function seedDelivery(prisma: PrismaClient): Promise<void> {
  const admin = await prisma.user.findFirst({ where: { isSuperAdmin: true } });
  if (!admin) return;
  console.log('[SEED] Seeding demo parcels and telesales...');
  const now = Date.now();
  const ago = (hours: number) => new Date(now - hours * HOUR_MS);

  if ((await prisma.shipment.count()) === 0) {
    const sale = await prisma.sale.findFirst({
      where: { deletedAt: null },
      include: { customer: true },
      orderBy: { numberValue: 'asc' },
    });
    await prisma.shipment.create({
      data: {
        provider: CourierProvider.PATHAO,
        consignmentId: 'DEMO261208PATHAO',
        invoiceNumber: sale?.number,
        saleId: sale?.id,
        branchId: sale?.branchId,
        storeName: 'Demo store',
        recipientName: sale?.customer.name ?? 'Demo Customer',
        recipientPhone: sale?.customer.phone ?? '+8801700000028',
        address: 'House 12, Road 5, Dhanmondi',
        area: 'Dhanmondi, Dhaka',
        itemType: 'PARCEL',
        deliveryType: 'HOME',
        quantity: 1,
        weightKg: 0.5,
        amount: 1150,
        status: 'In transit',
        state: ShipmentState.IN_TRANSIT,
        deliveryFee: 70,
        bookedAt: ago(30),
        statusAt: ago(5),
        createdById: admin.id,
        events: {
          create: [
            {
              source: ShipmentEventSource.BOOKING,
              status: 'Pending',
              at: ago(30),
            },
            {
              source: ShipmentEventSource.WEBHOOK,
              status: 'In transit',
              at: ago(5),
            },
          ],
        },
      },
    });
    for (const [provider, consignmentId, status, state] of [
      [
        CourierProvider.STEADFAST,
        'DEMO312637778',
        'delivered',
        ShipmentState.DELIVERED,
      ],
      [
        CourierProvider.REDX,
        'DEMO26A1208REDX',
        'returned',
        ShipmentState.RETURNED,
      ],
    ] as const) {
      await prisma.shipment.create({
        data: {
          provider,
          consignmentId,
          trackingCode: consignmentId,
          recipientName: 'Demo Customer',
          recipientPhone: '+8801700000028',
          address: 'Kanaipur Bazar, Faridpur Sadar, Faridpur',
          amount: 2370,
          status,
          state,
          paymentStatus: state === ShipmentState.DELIVERED ? 'Paid' : null,
          deliveryFee: 120,
          bookedAt: ago(96),
          statusAt: ago(40),
          events: {
            create: {
              source: ShipmentEventSource.IMPORT,
              status,
              at: ago(40),
            },
          },
        },
      });
    }
  }

  if ((await prisma.fraudCheck.count()) === 0) {
    await prisma.fraudCheck.create({
      data: {
        phone: '+8801700000028',
        couriers: [
          { courier: 'Pathao', success: 6, cancelled: 1 },
          { courier: 'Steadfast', success: 3, cancelled: 2 },
        ],
        success: 9,
        cancelled: 3,
        checkedAt: new Date(now),
      },
    });
  }

  if ((await prisma.telesale.count()) === 0) {
    const [contact, product, results] = await Promise.all([
      prisma.contact.findFirst({
        where: { isCustomer: true, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.product.findFirst({
        where: { deletedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.telesaleResult.findMany({ orderBy: { sortOrder: 'asc' } }),
    ]);
    const common = {
      date: new Date(`${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`),
      salesmanId: admin.id,
      createdById: admin.id,
    };
    await prisma.telesale.createMany({
      data: [
        {
          ...common,
          contactId: contact?.id,
          isExistingCustomer: contact !== null,
          customerName: contact?.name ?? 'Demo Customer',
          customerPhone: contact?.phone ?? '+8801700000028',
          address: contact?.address,
          productId: product?.id,
          media: 'WhatsApp',
          note: 'Asked for the price with an exchange.',
          resultId: results[0]?.id,
        },
        {
          ...common,
          customerName: 'Tanvir Hasan',
          customerPhone: '+8801700000029',
          customProduct: 'Foldable phone, any brand',
          media: 'Messenger',
          resultId: results[1]?.id,
        },
      ],
    });
  }
}
