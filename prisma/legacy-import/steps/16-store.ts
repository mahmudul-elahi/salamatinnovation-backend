import { randomUUID } from 'node:crypto';
import {
  DeviceCondition,
  DiscountType,
  OfferType,
  OrderPaymentMethod,
  OrderPaymentState,
  OrderSource,
  OrderStatus,
  ReviewStatus,
  SalesChannel,
  SellRequestStatus,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { splitMoney } from '../../../src/modules/accounting/ledger/allocation.js';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import { formatDocumentNumber } from '../../../src/modules/document-sequences/document-types.js';
import { normalizeSerial } from '../../../src/modules/inventory/ledger/serials.js';
import { orderLine } from '../../../src/modules/orders/order-math.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { areaIdOf } from '../lib/areas.js';
import { raiseSequence } from '../lib/sequences.js';

type Row = Record<string, any>;

/** Laravel StatusEnum → an order's status. */
const ORDER_STATUS: Record<string, OrderStatus> = {
  '2': OrderStatus.PENDING,
  '3': OrderStatus.CANCELLED,
  '4': OrderStatus.APPROVED,
  '5': OrderStatus.PROCESSING,
  '6': OrderStatus.ON_THE_WAY,
  '7': OrderStatus.COMPLETE,
  '9': OrderStatus.RETURNED,
  '13': OrderStatus.CONFIRMED,
  '14': OrderStatus.HOLD,
};

/** Laravel's payment_method on an order. Nagad was taken by hand. */
const ORDER_METHOD: Record<string, OrderPaymentMethod> = {
  cod: OrderPaymentMethod.COD,
  online: OrderPaymentMethod.SSLCOMMERZ,
  emi: OrderPaymentMethod.SSLCOMMERZ,
  bkash: OrderPaymentMethod.BKASH,
};

const CONDITION: Record<string, DeviceCondition> = {
  brand_new: DeviceCondition.BRAND_NEW,
  like_new: DeviceCondition.LIKE_NEW,
  good: DeviceCondition.GOOD,
  fair: DeviceCondition.FAIR,
  poor: DeviceCondition.POOR,
};

const OFFER_TYPE: Record<string, OfferType> = {
  flash_sale: OfferType.FLASH_SALE,
  campaign: OfferType.CAMPAIGN,
  regular: OfferType.REGULAR,
};

const discountType = (v: unknown) =>
  String(v ?? '').toLowerCase() === 'percent'
    ? DiscountType.PERCENT
    : DiscountType.FIXED;

const amount = (v: unknown) => {
  const d = new Decimal(String(v ?? 0) || 0);
  return d.isNaN() ? new Decimal(0) : d;
};

const money = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * The online store: elite tiers, EMI banks, coupons (new_coupons; the older
 * `coupons` table was replaced in Laravel and is only reported), offers,
 * pre-owned devices, orders with their lines and payment attempts, reviews,
 * loyalty points, carts, wishlists and sell requests. Pictures (banners,
 * logos, pre-owned and sell request photos) come with the media step.
 *
 * Orders keep Laravel's grand total, shipping and coupon; the goods total is
 * what is left of the grand total, so an order adds up even where Laravel's
 * own lines and subtotal disagree (reported).
 */
export const storeStep: ImportStep = {
  name: 'store',
  description:
    'elite tiers, EMI, coupons, offers, pre-owned, orders, reviews, loyalty, carts, wishlists, sell requests',
  async run(ctx) {
    await eliteTiers(ctx);
    await emi(ctx);
    await coupons(ctx);
    await offers(ctx);
    await preOwned(ctx);
    await orders(ctx);
    await reviews(ctx);
    await loyalty(ctx);
    await carts(ctx);
    await wishlists(ctx);
    await sellRequests(ctx);
  },
};

async function eliteTiers({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('elites');
  for (const e of await legacy.rows<Row>(
    'SELECT * FROM elites WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(e.id))) continue;
    const raw: unknown =
      typeof e.benefits === 'string' ? safeJson(e.benefits) : e.benefits;
    const benefits = Array.isArray(raw)
      ? raw.map((b) => String(b).trim()).filter(Boolean)
      : [];
    const row = await prisma.eliteTier.create({
      data: {
        name: text(e.status_name, 100) ?? `Tier ${e.id}`,
        tagline: text(e.tagline, 255),
        benefits,
        minPoints: Number(e.point ?? 0),
        createdAt: date(e.created_at) ?? undefined,
      },
    });
    await ids.set('elites', e.id, row.id);
    report.count('elite tiers');
  }
}

async function emi({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('emi_banks');
  for (const b of await legacy.rows<Row>(
    'SELECT * FROM emi_banks ORDER BY id',
  )) {
    if (done.has(String(b.id))) continue;
    const name = text(b.bank_name, 150) ?? `Bank ${b.id}`;
    const row = await prisma.emiBank.upsert({
      where: { name },
      create: {
        name,
        gatewayKey: text(b.gw_key, 100),
        isActive: b.is_active === 1,
        createdAt: date(b.created_at) ?? undefined,
      },
      update: {},
    });
    await ids.set('emi_banks', b.id, row.id);
    report.count('EMI banks');
  }
  const banks = await ids.of('emi_banks');
  const data = [];
  for (const t of await legacy.rows<Row>(
    'SELECT * FROM emi_tenures ORDER BY id',
  )) {
    const bankId = banks.get(String(t.emi_bank_id));
    if (!bankId) continue;
    data.push({
      bankId,
      months: Number(t.months),
      chargeRate: String(t.charge_rate ?? 0),
      isActive: t.is_active === 1,
    });
  }
  const { count } = await prisma.emiTenure.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('EMI tenures', count);
}

async function coupons({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('new_coupons');
  const products = await ids.of('products');
  const categories = await ids.of('categories');
  const brands = await ids.of('brands');
  const scopes = await legacy.rows<Row>(
    'SELECT * FROM coupon_product_scopes WHERE deleted_at IS NULL ORDER BY id',
  );
  // Pre-owned targets need the pre-owned step; coupons come first, so their
  // pre-owned targets are added after it (preOwnedCouponTargets).
  for (const c of await legacy.rows<Row>(
    'SELECT * FROM new_coupons WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(c.id))) continue;
    const code = text(c.code, 50)?.toUpperCase();
    if (!code) continue;
    if (await prisma.coupon.findUnique({ where: { code } })) {
      report.problem('Coupon code used twice: the later one skipped', code);
      continue;
    }
    const type = String(c.type ?? 'all');
    const targets = scopes
      .filter((s) => s.new_coupon_id === c.id && type !== 'pre_owned')
      .map((s) => ({
        productId: s.product_id
          ? products.get(String(s.product_id))
          : undefined,
        categoryId: s.category_id
          ? categories.get(String(s.category_id))
          : undefined,
        brandId: s.brand_id ? brands.get(String(s.brand_id)) : undefined,
      }))
      .filter((t) => t.productId || t.categoryId || t.brandId);
    const scoped = type !== 'all';
    // A scoped coupon with nothing left to apply to would be for everything.
    const orphan = scoped && type !== 'pre_owned' && targets.length === 0;
    if (orphan) {
      report.problem(
        'Coupon whose products, categories or brands are gone: imported inactive',
        code,
      );
    }
    const start = date(c.start_date) ?? date(c.created_at)!;
    const row = await prisma.coupon.create({
      data: {
        code,
        discountType: discountType(c.discount_type),
        discountValue: String(c.discount_value ?? 0),
        minPurchase: c.min_purchase_amount
          ? String(c.min_purchase_amount)
          : null,
        startDate: start,
        endDate: date(c.end_date) ?? start,
        usageLimit: c.usage_limit ? Number(c.usage_limit) : null,
        perCustomerLimit: null,
        isPublic: c.is_public === 1,
        channels: [SalesChannel.ONLINE],
        isActive: c.status === 1 && !orphan,
        createdAt: date(c.created_at) ?? undefined,
        targets: { create: targets },
      },
    });
    await ids.set('new_coupons', c.id, row.id);
    report.count('coupons');
  }
  const [old] = await legacy.rows<{ n: number }>(
    'SELECT COUNT(*) n FROM coupons WHERE deleted_at IS NULL',
  );
  if (old?.n) {
    report.problem(
      'Coupons of the old coupons table (replaced in Laravel): not imported',
      `${old.n} rows`,
    );
  }
}

/** Pre-owned coupon targets, once the pre-owned devices exist. */
async function preOwnedCouponTargets({ prisma, legacy, ids }: ImportContext) {
  const coupons = await ids.of('new_coupons');
  const preOwned = await ids.of('pre_owneds');
  for (const s of await legacy.rows<Row>(
    `SELECT s.* FROM coupon_product_scopes s JOIN new_coupons c ON c.id = s.new_coupon_id
     WHERE s.deleted_at IS NULL AND c.type = 'pre_owned' ORDER BY s.id`,
  )) {
    const couponId = coupons.get(String(s.new_coupon_id));
    const preOwnedId = s.pre_owned_id
      ? preOwned.get(String(s.pre_owned_id))
      : undefined;
    if (!couponId || !preOwnedId) continue;
    const exists = await prisma.couponTarget.findFirst({
      where: { couponId, preOwnedId },
    });
    if (!exists)
      await prisma.couponTarget.create({ data: { couponId, preOwnedId } });
  }
  // A pre-owned coupon left with no target would be for everything.
  await prisma.coupon.updateMany({
    where: {
      id: {
        in: (
          await legacy.rows<Row>(
            `SELECT id FROM new_coupons WHERE type = 'pre_owned' AND deleted_at IS NULL`,
          )
        )
          .map((c) => coupons.get(String(c.id)))
          .filter((id): id is string => !!id),
      },
      targets: { none: {} },
    },
    data: { isActive: false },
  });
}

async function offers({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('offers');
  const variants = await ids.of('product_variants');
  const items = await legacy.rows<Row>(
    'SELECT * FROM offer_products ORDER BY id',
  );
  for (const o of await legacy.rows<Row>('SELECT * FROM offers ORDER BY id')) {
    if (done.has(String(o.id))) continue;
    const seen = new Set<string>();
    const lines = [];
    for (const i of items.filter((i) => i.offer_id === o.id)) {
      const variantId = variants.get(String(i.product_variant_id));
      if (!variantId || seen.has(variantId)) continue;
      seen.add(variantId);
      lines.push({
        variantId,
        discountType: i.discount_type ? discountType(i.discount_type) : null,
        discountAmount: i.discount_amount ? String(i.discount_amount) : null,
        specialPrice: i.special_price ? String(i.special_price) : null,
        sortOrder: lines.length,
      });
    }
    const startsAt = date(o.start_at) ?? date(o.created_at)!;
    const row = await prisma.offer.create({
      data: {
        title: text(o.title, 255) ?? `Offer ${o.id}`,
        slug: text(o.slug, 255) ?? `offer-${o.id}`,
        description: text(o.description),
        type: OFFER_TYPE[String(o.type)] ?? OfferType.REGULAR,
        startsAt,
        endsAt: date(o.end_at) ?? startsAt,
        priority: Number(o.priority ?? 0),
        isActive: o.is_active === 1,
        createdAt: date(o.created_at) ?? undefined,
        items: { create: lines },
      },
    });
    await ids.set('offers', o.id, row.id);
    report.count('offers');
    report.count('offer items', lines.length);
  }
}

async function preOwned(ctx: ImportContext) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('pre_owneds');
  for (const p of await legacy.rows<Row>(
    'SELECT * FROM pre_owneds WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(p.id))) continue;
    const serial = normalizeSerial(String(p.serial_number ?? ''));
    const unit = serial
      ? await prisma.serialUnit.findUnique({
          where: { serial },
          select: { id: true, preOwned: { select: { id: true } } },
        })
      : null;
    if (!unit) {
      report.problem(
        'Pre-owned device with an unknown serial: skipped',
        `#${p.id} ${serial}`,
      );
      continue;
    }
    if (unit.preOwned) {
      report.problem(
        'Pre-owned listed twice for one unit: the later one skipped',
        `#${p.id} ${serial}`,
      );
      await ids.set('pre_owneds', p.id, unit.preOwned.id);
      continue;
    }
    const discount = amount(p.discount_amount);
    const row = await prisma.preOwned.create({
      data: {
        serialUnitId: unit.id,
        price: String(p.price ?? 0),
        discountType:
          p.discount_type && discount.gt(0)
            ? discountType(p.discount_type)
            : null,
        discountValue: discount.toFixed(2),
        bookingAmount: p.booking_amount ? String(p.booking_amount) : null,
        purchasePoint: Number(p.purchase_point ?? 0),
        batteryHealth: text(p.battery_health, 100),
        hasBox: p.box === 1,
        chargingTime: text(p.charging_time, 100),
        officialWarranty: text(p.official_service_warranty, 255),
        description: text(p.description),
        isActive: p.is_sold !== 1,
        createdAt: date(p.created_at) ?? undefined,
      },
    });
    await ids.set('pre_owneds', p.id, row.id);
    report.count('pre-owned devices');
  }
  const map = await ids.of('pre_owneds');
  const values = await ids.of('attribute_values');
  const attrs = [];
  for (const a of await legacy.rows<Row>(
    'SELECT * FROM pre_owned_attributes',
  )) {
    const preOwnedId = map.get(String(a.pre_owned_id));
    const attributeValueId = values.get(String(a.attribute_value_id));
    if (preOwnedId && attributeValueId)
      attrs.push({ preOwnedId, attributeValueId });
  }
  report.count(
    'pre-owned attributes',
    (
      await prisma.preOwnedAttribute.createMany({
        data: attrs,
        skipDuplicates: true,
      })
    ).count,
  );
  const cares = await ids.of('cares');
  const plans = [];
  for (const c of await legacy.rows<Row>(
    'SELECT * FROM pre_owned_cares WHERE deleted_at IS NULL',
  )) {
    const preOwnedId = map.get(String(c.pre_owned_id));
    const carePlanId = cares.get(String(c.care_id));
    if (preOwnedId && carePlanId) plans.push({ preOwnedId, carePlanId });
  }
  report.count(
    'pre-owned care plans',
    (
      await prisma.preOwnedCarePlan.createMany({
        data: plans,
        skipDuplicates: true,
      })
    ).count,
  );
  await preOwnedCouponTargets(ctx);
}

/** Laravel contact id → contact, and the storefront account if it has one. */
async function people({ prisma, ids }: ImportContext) {
  const contacts = await ids.of('contacts');
  const accounts = await ids.of('customer_accounts');
  const unknown = contacts.get('null')!;
  const byPhone = new Map(
    (await prisma.contact.findMany({ select: { id: true, phone: true } })).map(
      (c) => [c.phone, c.id],
    ),
  );
  return {
    unknown,
    contact: (id: unknown) => (id ? contacts.get(String(id)) : undefined),
    account: (id: unknown) => (id ? accounts.get(String(id)) : undefined),
    byPhone: (raw: unknown) => {
      const phone = normalizePhone(String(raw ?? ''));
      return phone ? byPhone.get(phone) : undefined;
    },
  };
}

async function orders(ctx: ImportContext) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('orders');
  const who = await people(ctx);
  const variants = await ids.of('product_variants');
  const products = await ids.of('products');
  const preOwned = await ids.of('pre_owneds');
  const cares = await ids.of('cares');
  const branches = await ids.of('tenants');

  // A line with only a product: its first variant.
  const firstVariant = new Map<string, string>();
  for (const v of await prisma.productVariant.findMany({
    select: { id: true, productId: true },
    orderBy: [{ sortOrder: 'asc' }],
  })) {
    if (!firstVariant.has(v.productId)) firstVariant.set(v.productId, v.id);
  }
  const preOwnedVariant = new Map(
    (
      await prisma.preOwned.findMany({
        select: { id: true, serialUnit: { select: { variantId: true } } },
      })
    ).map((p) => [p.id, p.serialUnit.variantId]),
  );
  const carePlans = new Map(
    (
      await prisma.carePlan.findMany({
        select: { id: true, name: true, percent: true },
      })
    ).map((c) => [c.id, c]),
  );
  const productCare = new Map(
    (await legacy.rows<Row>('SELECT id, care_id FROM product_cares')).map(
      (r) => [r.id, r.care_id],
    ),
  );
  const preOwnedCare = new Map(
    (await legacy.rows<Row>('SELECT id, care_id FROM pre_owned_cares')).map(
      (r) => [r.id, r.care_id],
    ),
  );
  const customers = new Map(
    (await legacy.rows<Row>('SELECT id, phone FROM customers')).map((r) => [
      r.id,
      r.phone,
    ]),
  );
  const coupons = new Map(
    (await prisma.coupon.findMany({ select: { id: true, code: true } })).map(
      (c) => [c.code, c.id],
    ),
  );
  const districts = new Set(
    (await prisma.district.findMany({ select: { id: true } })).map((d) => d.id),
  );
  const areas = new Set(
    (await prisma.area.findMany({ select: { id: true } })).map((a) => a.id),
  );
  const contactInfo = new Map(
    (
      await prisma.contact.findMany({
        select: { id: true, name: true, phone: true },
      })
    ).map((c) => [c.id, c]),
  );
  const lines = new Map<number, Row[]>();
  for (const l of await legacy.rows<Row>(
    'SELECT * FROM order_lists WHERE deleted_at IS NULL ORDER BY id',
  )) {
    const list = lines.get(l.order_id) ?? [];
    list.push(l);
    lines.set(l.order_id, list);
  }
  const payments = new Map<number, Row[]>();
  for (const p of await legacy.rows<Row>(
    'SELECT * FROM order_payment_histories ORDER BY id',
  )) {
    const list = payments.get(p.order_id) ?? [];
    list.push(p);
    payments.set(p.order_id, list);
  }
  const tranIds = new Set<string>();

  let top = 0;
  const linePairs: [number, string][] = [];
  for (const o of await legacy.rows<Row>('SELECT * FROM orders ORDER BY id')) {
    top = Math.max(top, o.id);
    if (done.has(String(o.id))) continue;
    const day = date(o.created_at)!;
    const customerId =
      who.contact(o.contact_id) ??
      (o.customer_id ? who.byPhone(customers.get(o.customer_id)) : undefined) ??
      who.unknown;
    if (customerId === who.unknown)
      report.count('orders without a customer (Unknown)');
    const contact = contactInfo.get(customerId);
    const custom: unknown =
      typeof o.custom_value === 'string'
        ? safeJson(o.custom_value)
        : o.custom_value;
    const customName =
      custom && typeof custom === 'object'
        ? text((custom as Row).customer_name, 191)
        : null;
    const status = ORDER_STATUS[String(o.status)] ?? OrderStatus.PENDING;
    const method = ORDER_METHOD[String(o.payment_method)];
    if (!method) {
      report.problem(
        `Order paid by ${o.payment_method}: imported as cash on delivery`,
        `#${o.id}`,
      );
    }

    const items: Prisma.OrderItemCreateWithoutOrderInput[] = [];
    const ids_: [number, string][] = [];
    for (const l of lines.get(o.id) ?? []) {
      const preOwnedId = l.pre_owned_id
        ? preOwned.get(String(l.pre_owned_id))
        : undefined;
      const productId = products.get(String(l.product_id));
      const variantId =
        (preOwnedId && preOwnedVariant.get(preOwnedId)) ||
        variants.get(String(l.product_variant_id)) ||
        (productId ? firstVariant.get(productId) : undefined);
      if (!variantId) {
        report.problem(
          'Order line of an unknown product: skipped',
          `order #${o.id}`,
        );
        continue;
      }
      const unitPrice = money(amount(l.product_price));
      const off =
        l.final_price !== null && l.final_price !== undefined
          ? unitPrice.minus(amount(l.final_price))
          : amount(l.discount_amount);
      const unitDiscount = Decimal.min(unitPrice, Decimal.max(0, money(off)));
      const careLegacy = l.product_care_id
        ? productCare.get(l.product_care_id)
        : l.pre_owned_care_id
          ? preOwnedCare.get(l.pre_owned_care_id)
          : undefined;
      const plan = careLegacy
        ? carePlans.get(cares.get(String(careLegacy)) ?? '')
        : undefined;
      const quantity = Math.max(1, Math.round(Number(l.quantity ?? 1)));
      const carePercent = plan
        ? new Decimal(plan.percent.toString())
        : new Decimal(0);
      const { lineTotal, careCharge } = orderLine({
        quantity: preOwnedId ? 1 : quantity,
        unitPrice,
        unitDiscount,
        carePercent,
      });
      const giftId = l.gift_product_variant_id
        ? variants.get(String(l.gift_product_variant_id))
        : undefined;
      const id = randomUUID();
      items.push({
        id,
        variant: { connect: { id: variantId } },
        quantity: preOwnedId ? 1 : quantity,
        unitPrice: unitPrice.toFixed(2),
        unitDiscount: unitDiscount.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
        ...(plan
          ? {
              carePlan: { connect: { id: plan.id } },
              carePlanName: plan.name.slice(0, 255),
              carePercent: carePercent.toFixed(4),
              careCharge: careCharge.toFixed(2),
            }
          : {}),
        purchasePoint: Number(l.purchase_point ?? 0),
        ...(giftId ? { giftVariant: { connect: { id: giftId } } } : {}),
        ...(preOwnedId ? { preOwned: { connect: { id: preOwnedId } } } : {}),
        sortOrder: items.length,
      });
      ids_.push([l.id, id]);
    }

    const grandTotal = money(Decimal.max(0, amount(o.grand_total)));
    const shippingCharge = money(Decimal.max(0, amount(o.shipping_charge)));
    const couponDiscount = money(Decimal.max(0, amount(o.discount_amount)));
    // The coupon over the lines, as the app splits it, so approving the
    // order keeps the discount.
    if (couponDiscount.gt(0) && items.length) {
      const shares = splitMoney(
        couponDiscount,
        items.map((i) => new Decimal(String(i.lineTotal))),
      );
      items.forEach((i, k) => (i.couponDiscount = shares[k]!.toFixed(2)));
    }
    const careTotal = items.reduce(
      (s, i) => s.plus(String(i.careCharge ?? 0)),
      new Decimal(0),
    );
    const goodsTotal = Decimal.max(
      0,
      grandTotal.minus(shippingCharge).plus(couponDiscount).minus(careTotal),
    );
    const lineSum = items.reduce(
      (s, i) => s.plus(String(i.lineTotal)),
      new Decimal(0),
    );
    if (items.length && lineSum.minus(goodsTotal).abs().gt(1)) {
      report.count('orders whose lines differ from their total (Laravel)');
    }
    const due = Decimal.max(0, amount(o.due_amount));
    const paidAmount = Decimal.min(
      grandTotal,
      Decimal.max(0, grandTotal.minus(due)),
    );
    const districtId =
      o.new_district_id && districts.has(Number(o.new_district_id))
        ? Number(o.new_district_id)
        : null;
    const mergedId = areaIdOf(o.area_id);
    const areaId = mergedId && areas.has(mergedId) ? mergedId : null;
    const couponCode = text(o.coupon_code, 50)?.toUpperCase() ?? null;
    const oldNumber = text(o.invoice_number, 100);
    const number = formatDocumentNumber('ORDER', o.id, day, 'Asia/Dhaka');

    const orderPayments: Prisma.OrderPaymentCreateWithoutOrderInput[] = [];
    for (const p of payments.get(o.id) ?? []) {
      let tranId = text(p.transaction_id, 60) ?? `LEGACY-PAY-${p.id}`;
      if (tranIds.has(tranId)) tranId = `LEGACY-PAY-${p.id}`;
      tranIds.add(tranId);
      const raw =
        typeof p.gateway_response === 'string'
          ? safeJson(p.gateway_response)
          : p.gateway_response;
      orderPayments.push({
        gateway:
          String(p.payment_method) === 'bkash'
            ? OrderPaymentMethod.BKASH
            : OrderPaymentMethod.SSLCOMMERZ,
        status:
          p.status === 1
            ? OrderPaymentState.SUCCESSFUL
            : OrderPaymentState.FAILED,
        amount: String(p.amount ?? 0),
        tranId,
        raw: raw ?? undefined,
        createdAt: date(p.created_at) ?? undefined,
      });
    }

    const history: Prisma.OrderStatusHistoryCreateWithoutOrderInput[] = [
      { from: null, to: OrderStatus.PENDING, at: day },
    ];
    if (status !== OrderStatus.PENDING) {
      history.push({
        from: OrderStatus.PENDING,
        to: status,
        at: date(o.updated_at) ?? day,
        note: 'Old system: only the last status is known',
      });
    }

    const accountId = who.account(o.contact_id);
    const branchId = o.tenant_id
      ? branches.get(String(o.tenant_id))
      : undefined;
    const couponId = couponCode ? coupons.get(couponCode) : undefined;
    const row = await prisma.order.create({
      data: {
        number,
        numberValue: o.id,
        source: OrderSource.STOREFRONT,
        status,
        customer: { connect: { id: customerId } },
        ...(accountId ? { account: { connect: { id: accountId } } } : {}),
        paymentMethod: method ?? OrderPaymentMethod.COD,
        bookingTotal: money(
          Decimal.max(0, amount(o.total_booking_amount)),
        ).toFixed(2),
        goodsTotal: goodsTotal.toFixed(2),
        careTotal: careTotal.toFixed(2),
        couponCode,
        ...(couponId ? { coupon: { connect: { id: couponId } } } : {}),
        couponDiscount: couponDiscount.toFixed(2),
        shippingCharge: shippingCharge.toFixed(2),
        grandTotal: grandTotal.toFixed(2),
        paidAmount: paidAmount.toFixed(2),
        recipientName:
          text(o.recipient_name, 191) ??
          customName ??
          contact?.name.slice(0, 191) ??
          '-',
        recipientPhone:
          normalizePhone(String(o.recipient_phone ?? '')) ??
          text(o.recipient_phone, 30) ??
          contact?.phone.slice(0, 30) ??
          '-',
        street: text(o.address, 1000) ?? '-',
        ...(districtId ? { district: { connect: { id: districtId } } } : {}),
        ...(areaId ? { area: { connect: { id: areaId } } } : {}),
        customerNote: text(o.customer_note, 2000),
        note:
          [
            oldNumber && oldNumber !== number && `Old system ${oldNumber}`,
            text(o.note),
          ]
            .filter(Boolean)
            .join(' · ')
            .slice(0, 2000) || null,
        ...(branchId ? { branch: { connect: { id: branchId } } } : {}),
        deletedAt: date(o.deleted_at),
        createdAt: day,
        items: { create: items },
        payments: { create: orderPayments },
        history: { create: history },
      },
    });
    await ids.set('orders', o.id, row.id);
    linePairs.push(...ids_);
    report.count(o.deleted_at ? 'orders (deleted in Laravel)' : 'orders');
    report.count('order lines', items.length);
    report.count('order payment attempts', orderPayments.length);
  }
  await ids.setMany('order_lists', linePairs);
  await raiseSequence(prisma, 'ORDER', top);
  const [logs] = await legacy.rows<{ n: number }>(
    'SELECT COUNT(*) n FROM customer_coupon_logs',
  );
  if (logs?.n) {
    report.problem(
      'Coupon use logs: not imported (an order carries its coupon)',
      `${logs.n} rows`,
    );
  }
}

async function reviews(ctx: ImportContext) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('reviews');
  const products = await ids.of('products');
  const lines = await ids.of('order_lists');
  const who = await people(ctx);
  for (const r of await legacy.rows<Row>(
    'SELECT * FROM reviews WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(r.id))) continue;
    const productId = products.get(String(r.product_id));
    if (!productId) {
      report.problem('Review of an unknown product: skipped', `#${r.id}`);
      continue;
    }
    const orderItemId = r.order_detail_id
      ? lines.get(String(r.order_detail_id))
      : undefined;
    const row = await prisma.review.create({
      data: {
        productId,
        accountId: who.account(r.contact_id) ?? null,
        orderItemId: orderItemId ?? null,
        customerName: text(r.customer_name, 255) ?? 'Customer',
        rating: Math.min(5, Math.max(1, Number(r.rating ?? 5))),
        comment: text(r.comment),
        status:
          r.status === 1 || r.status === 4
            ? ReviewStatus.APPROVED
            : r.status === 3
              ? ReviewStatus.REJECTED
              : ReviewStatus.PENDING,
        isStaffEntry: r.is_admin_review === 1,
        createdAt: date(r.created_at) ?? undefined,
      },
    });
    await ids.set('reviews', r.id, row.id);
    report.count('reviews');
  }
}

/**
 * Points earned in Laravel, then one entry for whatever its total had that
 * the entries don't explain, so the entries add up to the contact's points.
 */
async function loyalty(ctx: ImportContext) {
  const { prisma, legacy, ids, report } = ctx;
  if ((await prisma.loyaltyEntry.count()) > 0) return;
  const who = await people(ctx);
  const orders = await ids.of('orders');
  const balance = new Map<string, number>();
  const data = [];
  for (const t of await legacy.rows<Row>(
    'SELECT * FROM point_transactions ORDER BY contact_id, created_at, id',
  )) {
    const contactId = who.contact(t.contact_id);
    if (!contactId) continue;
    const sign = String(t.type) === 'earn' ? 1 : -1;
    const points = sign * Math.abs(Number(t.points ?? 0));
    const after = (balance.get(contactId) ?? 0) + points;
    balance.set(contactId, after);
    data.push({
      contactId,
      orderId: t.order_id ? (orders.get(String(t.order_id)) ?? null) : null,
      points,
      balanceAfter: after,
      note: text(t.note, 500),
      createdAt: date(t.created_at) ?? undefined,
    });
  }
  const totals = await prisma.contact.findMany({
    where: {
      OR: [{ loyaltyPoints: { gt: 0 } }, { id: { in: [...balance.keys()] } }],
    },
    select: { id: true, loyaltyPoints: true },
  });
  for (const c of totals) {
    const have = balance.get(c.id) ?? 0;
    if (have === c.loyaltyPoints) continue;
    data.push({
      contactId: c.id,
      orderId: null,
      points: c.loyaltyPoints - have,
      balanceAfter: c.loyaltyPoints,
      note: 'Carried over from the old system',
      createdAt: undefined,
    });
    report.count('loyalty balances carried over');
  }
  await prisma.loyaltyEntry.createMany({ data });
  report.count('loyalty entries', data.length);
}

async function carts(ctx: ImportContext) {
  const { prisma, legacy, report } = ctx;
  if ((await prisma.cartItem.count()) > 0) return;
  const who = await people(ctx);
  const variants = await ctx.ids.of('product_variants');
  const preOwned = await ctx.ids.of('pre_owneds');
  const cares = await ctx.ids.of('cares');
  const productCare = new Map(
    (await legacy.rows<Row>('SELECT id, care_id FROM product_cares')).map(
      (r) => [r.id, r.care_id],
    ),
  );
  const preOwnedVariant = new Map(
    (
      await prisma.preOwned.findMany({
        select: { id: true, serialUnit: { select: { variantId: true } } },
      })
    ).map((p) => [p.id, p.serialUnit.variantId]),
  );
  const data = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const i of await legacy.rows<Row>(
    `SELECT i.*, c.contact_id FROM cart_items i JOIN carts c ON c.id = i.cart_id ORDER BY i.id DESC`,
  )) {
    const accountId = who.account(i.contact_id);
    const preOwnedId = i.pre_owned_id
      ? preOwned.get(String(i.pre_owned_id))
      : undefined;
    const variantId =
      (preOwnedId && preOwnedVariant.get(preOwnedId)) ||
      variants.get(String(i.product_variant_id));
    if (!accountId || !variantId) {
      skipped++;
      continue;
    }
    const lineKey = preOwnedId ?? variantId;
    if (seen.has(`${accountId}:${lineKey}`)) continue;
    seen.add(`${accountId}:${lineKey}`);
    const care = i.product_care_id
      ? productCare.get(i.product_care_id)
      : undefined;
    data.push({
      accountId,
      variantId,
      preOwnedId: preOwnedId ?? null,
      lineKey,
      quantity: preOwnedId ? 1 : Math.max(1, Number(i.quantity ?? 1)),
      carePlanId: care ? (cares.get(String(care)) ?? null) : null,
      giftVariantId: i.gift_product_variant_id
        ? (variants.get(String(i.gift_product_variant_id)) ?? null)
        : null,
      isSelected: i.is_select === 1,
      createdAt: date(i.created_at) ?? undefined,
    });
  }
  const { count } = await prisma.cartItem.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('cart items', count);
  if (skipped) {
    report.problem(
      'Cart items of a customer without a login, or of a product gone: skipped',
      `${skipped} rows`,
    );
  }
}

async function wishlists(ctx: ImportContext) {
  const { prisma, legacy, report } = ctx;
  const who = await people(ctx);
  const variants = await ctx.ids.of('product_variants');
  const data = [];
  let skipped = 0;
  for (const i of await legacy.rows<Row>(
    `SELECT i.*, w.contact_id FROM wishlist_items i JOIN wishlists w ON w.id = i.wishlist_id ORDER BY i.id`,
  )) {
    const accountId = who.account(i.contact_id);
    const variantId = variants.get(String(i.product_variant_id));
    if (!accountId || !variantId) {
      skipped++;
      continue;
    }
    data.push({
      accountId,
      variantId,
      createdAt: date(i.created_at) ?? undefined,
    });
  }
  const { count } = await prisma.wishlistItem.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('wishlist items', count);
  if (skipped) {
    report.problem(
      'Wishlist items of a customer without a login, or of a product gone: skipped',
      `${skipped} rows`,
    );
  }
}

async function sellRequests(ctx: ImportContext) {
  const { prisma, legacy, ids, report } = ctx;
  const done = await ids.of('sell_device_requests');
  const who = await people(ctx);
  const categories = await ids.of('categories');
  const brands = await ids.of('brands');
  const districts = new Set(
    (await prisma.district.findMany({ select: { id: true } })).map((d) => d.id),
  );
  const features = await legacy.rows<Row>(
    'SELECT * FROM sell_device_request_features ORDER BY id',
  );
  let top = 0;
  for (const s of await legacy.rows<Row>(
    'SELECT * FROM sell_device_requests WHERE deleted_at IS NULL ORDER BY id',
  )) {
    top = Math.max(top, s.id);
    if (done.has(String(s.id))) continue;
    const contactId = who.contact(s.contact_id);
    const districtId =
      s.new_district_id && districts.has(Number(s.new_district_id))
        ? Number(s.new_district_id)
        : null;
    const row = await prisma.sellRequest.create({
      data: {
        seq: s.id,
        accountId: who.account(s.contact_id) ?? null,
        contactId: contactId && contactId !== who.unknown ? contactId : null,
        phone:
          normalizePhone(String(s.phone_number ?? '')) ??
          text(s.phone_number, 20) ??
          '-',
        title: text(s.ad_title, 120) ?? '-',
        categoryId: s.category_id
          ? (categories.get(String(s.category_id)) ?? null)
          : null,
        brandId: s.brand_id ? (brands.get(String(s.brand_id)) ?? null) : null,
        districtId,
        model: text(s.model, 191) ?? '-',
        condition: CONDITION[String(s.condition)] ?? DeviceCondition.GOOD,
        ram: text(s.ram, 50),
        storage: text(s.storage, 50),
        color: text(s.color, 50),
        isExchangePossible: s.is_exchange_possible === 1,
        askingPrice: String(s.asking_price ?? 0),
        isNegotiable: s.is_negotiable === 1,
        videoUrl: text(s.video_url, 500),
        description: text(s.description, 2000),
        features: features
          .filter((f) => f.sell_device_request_id === s.id)
          .map((f) => ({
            name: text(f.feature_name, 100) ?? '-',
            value: text(f.feature_value, 255) ?? '',
          })),
        status:
          s.status === 3
            ? SellRequestStatus.REJECTED
            : s.status === 4
              ? SellRequestStatus.APPROVED
              : SellRequestStatus.PENDING,
        createdAt: date(s.created_at) ?? undefined,
      },
    });
    await ids.set('sell_device_requests', s.id, row.id);
    report.count('sell requests');
  }
  if (top) {
    await prisma.$executeRawUnsafe(
      `SELECT setval(pg_get_serial_sequence('sell_requests', 'seq'), GREATEST(${top}, (SELECT COALESCE(MAX(seq), 1) FROM sell_requests)))`,
    );
  }
}

function safeJson(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
}
