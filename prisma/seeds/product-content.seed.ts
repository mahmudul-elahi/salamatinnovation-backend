import { PrismaClient } from '@prisma/client';
import { specKey } from '../../src/modules/product-content/services/spec-groups.service.js';

const CARE_PLANS = [
  {
    name: 'Screen Care 1 Year',
    percent: '5',
    description: 'One screen replacement within a year of purchase.',
  },
  {
    name: 'Extended Warranty 1 Year',
    percent: '8',
    description: 'A second year of warranty after the official one.',
  },
  {
    name: 'Accidental Damage 6 Months',
    percent: '6',
    description: 'Repairs after drops and liquid damage for six months.',
  },
];

const SPEC_GROUPS: { name: string; items: string[] }[] = [
  { name: 'Display', items: ['Size', 'Type', 'Resolution', 'Refresh rate'] },
  { name: 'Platform', items: ['Chipset', 'OS'] },
  { name: 'Memory', items: ['RAM', 'Storage', 'Card slot'] },
  { name: 'Camera', items: ['Main', 'Selfie', 'Video'] },
  { name: 'Battery', items: ['Capacity', 'Charging'] },
  { name: 'Body', items: ['Dimensions', 'Weight', 'Build'] },
];

/** Product slug to its specification rows: group, item, details. */
const PRODUCT_SPECS: Record<string, [string, string, string][]> = {
  'samsung-galaxy-s24': [
    ['Display', 'Size', '6.2 inches'],
    ['Display', 'Type', 'Dynamic LTPO AMOLED 2X, 120Hz, HDR10+'],
    ['Display', 'Resolution', '1080 x 2340 pixels'],
    ['Platform', 'Chipset', 'Exynos 2400'],
    ['Platform', 'OS', 'Android 14, One UI 6.1'],
    ['Memory', 'Card slot', 'No'],
    ['Camera', 'Main', '50 MP + 10 MP telephoto + 12 MP ultrawide'],
    ['Camera', 'Selfie', '12 MP'],
    ['Battery', 'Capacity', '4000 mAh'],
    ['Battery', 'Charging', '25W wired, 15W wireless'],
    ['Body', 'Weight', '167 g'],
  ],
  'iphone-15': [
    ['Display', 'Size', '6.1 inches'],
    ['Display', 'Type', 'Super Retina XDR OLED'],
    ['Platform', 'Chipset', 'Apple A16 Bionic'],
    ['Platform', 'OS', 'iOS 17'],
    ['Camera', 'Main', '48 MP + 12 MP ultrawide'],
    ['Battery', 'Capacity', '3349 mAh'],
    ['Body', 'Weight', '171 g'],
  ],
};

const WARRANTY_TEXTS = [
  'One year official warranty. Bring the box, the invoice and the phone to any service centre of the brand.',
  'Seven days replacement for a factory fault, then one year free service. Physical and liquid damage are not covered.',
];

const LABEL_DESIGNS = [
  {
    name: 'Shelf label 38 x 25 mm',
    widthMm: '38',
    heightMm: '25',
    isDefault: true,
    fields: [
      { key: 'PRODUCT', x: 1, y: 1, width: 36, height: 6, fontSize: 7 },
      { key: 'BARCODE', x: 2, y: 8, width: 34, height: 9 },
      { key: 'CODE', x: 2, y: 17, width: 20, height: 4, fontSize: 6 },
      {
        key: 'PRICE',
        x: 22,
        y: 17,
        width: 15,
        height: 6,
        fontSize: 9,
        bold: true,
        align: 'RIGHT',
      },
    ],
  },
  {
    name: 'Box label 50 x 30 mm',
    widthMm: '50',
    heightMm: '30',
    isDefault: false,
    fields: [
      { key: 'COMPANY', x: 1, y: 1, width: 48, height: 4, fontSize: 7 },
      { key: 'PRODUCT', x: 1, y: 6, width: 48, height: 5, fontSize: 8 },
      { key: 'VARIANT', x: 1, y: 11, width: 48, height: 4, fontSize: 7 },
      { key: 'BARCODE', x: 3, y: 16, width: 44, height: 9 },
      { key: 'SERIAL', x: 3, y: 25, width: 44, height: 4, fontSize: 7 },
    ],
  },
];

/** Phones offer these care plans. */
const PHONE_SLUGS = ['samsung-galaxy-s24', 'iphone-15', 'xiaomi-redmi-note-13'];

/**
 * Demo product content for local development: care plans, specification
 * groups, the specification tables of two phones, a free charger with the
 * Galaxy S24, warranty texts and barcode label designs. Create-if-missing: edits are left alone.
 */
export async function seedProductContent(prisma: PrismaClient): Promise<void> {
  console.log('[SEED] Seeding demo product content...');

  if ((await prisma.warrantyText.count()) === 0) {
    const [phones] = await Promise.all(
      WARRANTY_TEXTS.map((text) =>
        prisma.warrantyText.create({ data: { text } }),
      ),
    );
    await prisma.product.updateMany({
      where: { slug: { in: PHONE_SLUGS }, warrantyTextId: null },
      data: { warrantyTextId: phones.id },
    });
  }
  if ((await prisma.barcodeLabelDesign.count()) === 0) {
    await prisma.barcodeLabelDesign.createMany({ data: LABEL_DESIGNS });
  }

  const carePlanIds: string[] = [];
  for (const plan of CARE_PLANS) {
    const row =
      (await prisma.carePlan.findUnique({ where: { name: plan.name } })) ??
      (await prisma.carePlan.create({ data: plan }));
    carePlanIds.push(row.id);
  }

  const headings = new Map<string, string>();
  for (const [index, group] of SPEC_GROUPS.entries()) {
    const groupKey = specKey(null, group.name);
    const groupRow =
      (await prisma.specGroup.findUnique({ where: { uniqueKey: groupKey } })) ??
      (await prisma.specGroup.create({
        data: { name: group.name, uniqueKey: groupKey, sortOrder: index + 1 },
      }));
    headings.set(group.name, groupRow.id);
    for (const [itemIndex, item] of group.items.entries()) {
      const itemKey = specKey(groupRow.id, item);
      const itemRow =
        (await prisma.specGroup.findUnique({
          where: { uniqueKey: itemKey },
        })) ??
        (await prisma.specGroup.create({
          data: {
            parentId: groupRow.id,
            name: item,
            uniqueKey: itemKey,
            sortOrder: itemIndex + 1,
          },
        }));
      headings.set(`${group.name}/${item}`, itemRow.id);
    }
  }

  const products = await prisma.product.findMany({
    where: {
      slug: {
        in: [
          ...Object.keys(PRODUCT_SPECS),
          ...PHONE_SLUGS,
          'anker-20w-usb-c-charger',
        ],
      },
    },
    select: {
      id: true,
      slug: true,
      _count: { select: { specs: true, carePlans: true } },
    },
  });
  const bySlug = new Map(products.map((p) => [p.slug, p]));

  for (const [slug, rows] of Object.entries(PRODUCT_SPECS)) {
    const product = bySlug.get(slug);
    if (!product || product._count.specs > 0) continue;
    await prisma.productSpec.createMany({
      data: rows.map(([group, item, details], index) => ({
        productId: product.id,
        groupId: headings.get(group)!,
        itemId: headings.get(`${group}/${item}`)!,
        details,
        sortOrder: index + 1,
      })),
    });
  }

  for (const slug of PHONE_SLUGS) {
    const product = bySlug.get(slug);
    if (!product || product._count.carePlans > 0) continue;
    await prisma.productCarePlan.createMany({
      data: carePlanIds.map((carePlanId, index) => ({
        productId: product.id,
        carePlanId,
        sortOrder: index + 1,
      })),
    });
  }

  const phone = bySlug.get('samsung-galaxy-s24');
  const charger = bySlug.get('anker-20w-usb-c-charger');
  if (phone && charger) {
    const exists = await prisma.giftRule.findUnique({
      where: { productId: phone.id },
    });
    if (!exists) {
      await prisma.giftRule.create({
        data: {
          productId: phone.id,
          items: {
            create: [{ productId: charger.id, quantity: 1, sortOrder: 1 }],
          },
        },
      });
    }
  }
}
