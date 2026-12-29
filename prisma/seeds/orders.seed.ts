import { hash } from '@node-rs/bcrypt';
import {
  ContactOrigin,
  DocumentType,
  OrderConfirmationOptionType,
  OrderPaymentMethod,
  OrderSource,
  OrderStatus,
  type PrismaClient,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { ORIGIN_START } from '../../src/modules/contacts/contact-types.js';
import { DocumentSequenceService } from '../../src/modules/document-sequences/document-sequence.service.js';
import { orderLine, orderTotals } from '../../src/modules/orders/order-math.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

/**
 * Laravel's OrderConfirmationOptionSeeder (name, colour), and where an order
 * came from.
 */
const OPTIONS: Record<OrderConfirmationOptionType, [string, string][]> = {
  ADVANCE_MEDIA: [
    ['Bkash 22', 'pink'],
    ['Bkash 26', 'pink'],
    ['Nagad 28', 'orange'],
    ['SSL', 'success'],
    ['EMI', 'purple'],
    ['Cash', 'teal'],
  ],
  DELIVERY_STATUS: [
    ['Pending', 'secondary'],
    ['On Way', 'info'],
    ['Delivered', 'success'],
    ['Returned', 'danger'],
    ['Cancelled', 'brown'],
  ],
  DELIVERY_BY: [
    ['REDX', 'danger'],
    ['Pathao', 'orange'],
    ['SteadFast', 'primary'],
    ['Paperfly', 'info'],
    ['eCourier', 'success'],
    ['CarryBee', 'warning'],
    ['ParcelDex', 'purple'],
    ['CourrierFast', 'indigo'],
    ['Sundarban', 'teal'],
    ['SA Paribahan', 'brown'],
    ['Janani Express', 'pink'],
    ['Karatoa', 'secondary'],
    ['AJR', 'indigo'],
    ['Own Delivery', 'teal'],
  ],
  ORDER_MEDIA: [
    ['Phone Call', 'primary'],
    ['WhatsApp', 'success'],
    ['Messenger', 'info'],
    ['Website', 'indigo'],
    ['Walk-in', 'teal'],
  ],
  CHANNEL: [
    ['Facebook', 'primary'],
    ['Instagram', 'pink'],
    ['Google', 'orange'],
    ['Referral', 'purple'],
  ],
};

/** The order confirmation form's choices, for each type that has none yet. */
export async function seedOrderOptions(prisma: PrismaClient): Promise<void> {
  const present = await prisma.orderConfirmationOption.findMany({
    distinct: ['type'],
    select: { type: true },
  });
  const types = new Set<string>(present.map((row) => row.type));
  await prisma.orderConfirmationOption.createMany({
    data: Object.entries(OPTIONS)
      .filter(([type]) => !types.has(type))
      .flatMap(([type, options]) =>
        options.map(([name, color], i) => ({
          type: type as OrderConfirmationOptionType,
          name,
          color,
          sortOrder: i + 1,
        })),
      ),
  });
}

const CUSTOMER = {
  name: 'Demo Shopper',
  phone: '+8801700000025',
  email: 'shopper@example.com',
};

/**
 * A storefront customer (password Shopper@123456) with a cart, a wishlist
 * and a pending order, and an order taken on WhatsApp. Runs once: skipped
 * when any order exists.
 */
export async function seedOrders(prisma: PrismaClient): Promise<void> {
  if ((await prisma.order.count()) > 0) {
    console.log('[SEED] Orders already recorded; skipping the demo orders.');
    return;
  }
  const variant = await prisma.productVariant.findFirst({
    where: {
      product: { slug: 'anker-20w-usb-c-charger' },
      price: { isNot: null },
    },
    include: { price: true },
    orderBy: { sku: 'asc' },
  });
  const [admin, dhaka, media] = await Promise.all([
    prisma.user.findFirst({ where: { isSuperAdmin: true } }),
    prisma.district.findFirst({ where: { name: 'Dhaka' } }),
    prisma.orderConfirmationOption.findFirst({
      where: { type: OrderConfirmationOptionType.DELIVERY_STATUS },
      orderBy: { sortOrder: 'asc' },
    }),
  ]);
  if (!variant?.price || !admin || !dhaka) {
    console.log('[SEED] Demo products missing; skipping the demo orders.');
    return;
  }
  console.log('[SEED] Seeding demo orders...');
  const sequences = new DocumentSequenceService({
    get: () => Promise.resolve({ timeZone: 'Asia/Dhaka' }),
  } as unknown as SettingsService);
  const passwordHash = await hash('Shopper@123456');
  const unitPrice = new Decimal(variant.price.maxRetailPrice.toString());
  const shippingCharge = new Decimal(70);

  await prisma.$transaction(async (tx) => {
    const contact = await tx.contact.upsert({
      where: { phone: CUSTOMER.phone },
      update: {},
      create: {
        ...CUSTOMER,
        origin: ContactOrigin.STOREFRONT,
        ...ORIGIN_START.STOREFRONT,
      },
    });
    const account = await tx.customerAccount.upsert({
      where: { phone: CUSTOMER.phone },
      update: {},
      create: {
        ...CUSTOMER,
        emailVerifiedAt: new Date(),
        passwordHash,
        contactId: contact.id,
        cart: {
          create: { variantId: variant.id, lineKey: variant.id, quantity: 1 },
        },
        wishlist: { create: { variantId: variant.id } },
      },
    });
    for (const online of [true, false]) {
      const quantity = online ? 2 : 1;
      const line = orderLine({
        quantity,
        unitPrice,
        unitDiscount: new Decimal(0),
        carePercent: new Decimal(0),
      });
      const totals = orderTotals([line], {
        couponDiscount: new Decimal(0),
        shippingCharge,
      });
      const { value, number } = await sequences.next(tx, DocumentType.ORDER);
      const status = online ? OrderStatus.PENDING : OrderStatus.CONFIRMED;
      const order = await tx.order.create({
        data: {
          number,
          numberValue: value,
          source: online ? OrderSource.STOREFRONT : OrderSource.CONFIRMATION,
          status,
          customerId: contact.id,
          accountId: online ? account.id : null,
          email: online ? CUSTOMER.email : null,
          paymentMethod: OrderPaymentMethod.COD,
          goodsTotal: totals.goodsTotal.toFixed(4),
          shippingCharge: shippingCharge.toFixed(4),
          grandTotal: totals.grandTotal.toFixed(4),
          recipientName: CUSTOMER.name,
          recipientPhone: CUSTOMER.phone,
          street: 'House 12, Road 5, Dhanmondi',
          districtId: dhaka.id,
          createdById: online ? null : admin.id,
          items: {
            create: {
              variantId: variant.id,
              quantity,
              unitPrice: unitPrice.toFixed(4),
              lineTotal: line.lineTotal.toFixed(4),
            },
          },
          history: { create: { to: status } },
        },
      });
      if (!online) {
        await tx.orderConfirmation.create({
          data: {
            orderId: order.id,
            date: new Date(
              `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
            ),
            sourceMedia: 'WhatsApp',
            orderPersonId: admin.id,
            cod: totals.grandTotal.toFixed(4),
            deliveryStatusId: media?.id,
            createdById: admin.id,
          },
        });
      }
    }
  });
}
