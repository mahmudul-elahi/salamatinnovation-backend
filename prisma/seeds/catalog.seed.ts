import { Prisma, type PrismaClient } from '@prisma/client';
import {
  variantName,
  variantSignature,
} from '../../src/modules/catalog/catalog-text.js';

interface CategorySeed {
  name: string;
  slug: string;
  children?: CategorySeed[];
}

const CATEGORIES: CategorySeed[] = [
  {
    name: 'Smartphones',
    slug: 'smartphones',
    children: [
      { name: 'Android Phones', slug: 'android-phones' },
      { name: 'iPhone', slug: 'iphone' },
    ],
  },
  { name: 'Tablets', slug: 'tablets' },
  { name: 'Smart Watches', slug: 'smart-watches' },
  {
    name: 'Accessories',
    slug: 'accessories',
    children: [
      { name: 'Chargers & Cables', slug: 'chargers-cables' },
      { name: 'Earbuds', slug: 'earbuds' },
    ],
  },
];

const BRANDS = [
  { name: 'Samsung', slug: 'samsung', tagline: 'Do What You Can’t' },
  { name: 'Apple', slug: 'apple', tagline: 'Think Different' },
  { name: 'Xiaomi', slug: 'xiaomi', tagline: null },
  { name: 'Anker', slug: 'anker', tagline: 'Charge Fast, Live More' },
];

const ATTRIBUTES: {
  name: string;
  isColor: boolean;
  values: { value: string; colorHex?: string }[];
}[] = [
  {
    name: 'RAM',
    isColor: false,
    values: [{ value: '6GB' }, { value: '8GB' }, { value: '12GB' }],
  },
  {
    name: 'Storage',
    isColor: false,
    values: [{ value: '128GB' }, { value: '256GB' }, { value: '512GB' }],
  },
  {
    name: 'Color',
    isColor: true,
    values: [
      { value: 'Black', colorHex: '#1C1C1E' },
      { value: 'Blue', colorHex: '#3A5A8C' },
      { value: 'Marble Grey', colorHex: '#B8B8B5' },
      { value: 'White', colorHex: '#F5F5F0' },
    ],
  },
];

interface VariantSeed {
  sku: string;
  /** Attribute name to value, in the product's attribute order. */
  values: Record<string, string>;
  /** MRP; percent or fixed discount; dealer and B2B prices. */
  mrp: string;
  retail?: string;
  dealer?: string;
  b2b?: string;
  discountPercent?: string;
  discountFixed?: string;
}

interface ProductSeed {
  name: string;
  slug: string;
  code: string;
  category: string;
  brand: string;
  headline: string;
  tracking: 'NONE' | 'SERIAL';
  warrantyDays: number;
  isOnline: boolean;
  attributes: string[];
  variants: VariantSeed[];
}

const PRODUCTS: ProductSeed[] = [
  {
    name: 'Samsung Galaxy S24',
    slug: 'samsung-galaxy-s24',
    code: 'SAM-S24',
    category: 'android-phones',
    brand: 'samsung',
    headline: 'Galaxy AI is here',
    tracking: 'SERIAL',
    warrantyDays: 365,
    isOnline: true,
    attributes: ['RAM', 'Storage', 'Color'],
    variants: [
      {
        sku: 'SAM-S24-8-256-BLK',
        values: { RAM: '8GB', Storage: '256GB', Color: 'Black' },
        mrp: '124999',
        retail: '119999',
        dealer: '112000',
        b2b: '114500',
        discountFixed: '5000',
      },
      {
        sku: 'SAM-S24-8-256-GRY',
        values: { RAM: '8GB', Storage: '256GB', Color: 'Marble Grey' },
        mrp: '124999',
        retail: '119999',
        dealer: '112000',
        b2b: '114500',
        discountFixed: '5000',
      },
      {
        sku: 'SAM-S24-8-512-BLK',
        values: { RAM: '8GB', Storage: '512GB', Color: 'Black' },
        mrp: '139999',
        retail: '134999',
        dealer: '126000',
        b2b: '128500',
      },
      {
        sku: 'SAM-S24-8-512-GRY',
        values: { RAM: '8GB', Storage: '512GB', Color: 'Marble Grey' },
        mrp: '139999',
        retail: '134999',
        dealer: '126000',
        b2b: '128500',
      },
    ],
  },
  {
    name: 'iPhone 15',
    slug: 'iphone-15',
    code: 'APL-IP15',
    category: 'iphone',
    brand: 'apple',
    headline: 'Dynamic Island. 48MP Main camera. USB-C.',
    tracking: 'SERIAL',
    warrantyDays: 365,
    isOnline: true,
    attributes: ['Storage', 'Color'],
    variants: [
      {
        sku: 'APL-IP15-128-BLK',
        values: { Storage: '128GB', Color: 'Black' },
        mrp: '134999',
        dealer: '126000',
        discountPercent: '5',
      },
      {
        sku: 'APL-IP15-128-BLU',
        values: { Storage: '128GB', Color: 'Blue' },
        mrp: '134999',
        dealer: '126000',
        discountPercent: '5',
      },
      {
        sku: 'APL-IP15-256-BLK',
        values: { Storage: '256GB', Color: 'Black' },
        mrp: '149999',
        dealer: '140000',
      },
      {
        sku: 'APL-IP15-256-BLU',
        values: { Storage: '256GB', Color: 'Blue' },
        mrp: '149999',
        dealer: '140000',
      },
    ],
  },
  {
    name: 'Xiaomi Redmi Note 13',
    slug: 'xiaomi-redmi-note-13',
    code: 'XMI-RN13',
    category: 'android-phones',
    brand: 'xiaomi',
    headline: '120Hz AMOLED, 108MP camera',
    tracking: 'SERIAL',
    warrantyDays: 365,
    isOnline: true,
    attributes: ['RAM', 'Storage', 'Color'],
    variants: [
      {
        sku: 'XMI-RN13-6-128-BLK',
        values: { RAM: '6GB', Storage: '128GB', Color: 'Black' },
        mrp: '24999',
        retail: '23999',
        dealer: '21500',
        b2b: '22000',
        discountFixed: '1000',
      },
      {
        sku: 'XMI-RN13-8-256-BLK',
        values: { RAM: '8GB', Storage: '256GB', Color: 'Black' },
        mrp: '29999',
        retail: '28499',
        dealer: '25800',
        b2b: '26500',
      },
    ],
  },
  {
    name: 'Anker 20W USB-C Charger',
    slug: 'anker-20w-usb-c-charger',
    code: 'ANK-A2633',
    category: 'chargers-cables',
    brand: 'anker',
    headline: 'Compact PD fast charger',
    tracking: 'NONE',
    warrantyDays: 540,
    isOnline: true,
    attributes: [],
    variants: [
      {
        sku: 'ANK-A2633-WHT',
        values: {},
        mrp: '1650',
        retail: '1550',
        dealer: '1250',
        b2b: '1300',
        discountFixed: '100',
      },
    ],
  },
];

/** EAN-13 with its check digit, from a 12-digit body. */
export function ean13(body: string): string {
  const sum = [...body].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 === 0 ? 1 : 3),
    0,
  );
  return `${body}${(10 - (sum % 10)) % 10}`;
}

/**
 * Demo catalog for local development: categories, brands, attributes and a
 * few products with variants and prices. Create-if-missing by slug and SKU;
 * once seeded, the administrators' edits are left alone.
 */
export async function seedCatalog(prisma: PrismaClient): Promise<void> {
  console.log('[SEED] Seeding the demo catalog...');

  const categoryIds = new Map<string, string>();
  const seedCategories = async (
    nodes: CategorySeed[],
    parentId: string | null,
  ) => {
    for (const [index, node] of nodes.entries()) {
      const row =
        (await prisma.category.findUnique({ where: { slug: node.slug } })) ??
        (await prisma.category.create({
          data: {
            name: node.name,
            slug: node.slug,
            parentId,
            sortOrder: index + 1,
          },
        }));
      categoryIds.set(node.slug, row.id);
      await seedCategories(node.children ?? [], row.id);
    }
  };
  await seedCategories(CATEGORIES, null);

  const brandIds = new Map<string, string>();
  for (const [index, brand] of BRANDS.entries()) {
    const row =
      (await prisma.brand.findUnique({ where: { slug: brand.slug } })) ??
      (await prisma.brand.create({ data: { ...brand, sortOrder: index + 1 } }));
    brandIds.set(brand.slug, row.id);
  }

  const attributes = new Map<
    string,
    { id: string; values: Map<string, string> }
  >();
  for (const attribute of ATTRIBUTES) {
    const row =
      (await prisma.attribute.findUnique({
        where: { name: attribute.name },
      })) ??
      (await prisma.attribute.create({
        data: { name: attribute.name, isColor: attribute.isColor },
      }));
    const values = new Map<string, string>();
    for (const [index, value] of attribute.values.entries()) {
      const saved = await prisma.attributeValue.upsert({
        where: {
          attributeId_value: { attributeId: row.id, value: value.value },
        },
        create: {
          attributeId: row.id,
          value: value.value,
          colorHex: value.colorHex ?? null,
          sortOrder: index + 1,
        },
        update: {},
      });
      values.set(value.value, saved.id);
    }
    attributes.set(attribute.name, { id: row.id, values });
  }

  let created = 0;
  // Barcodes follow the variant's place in PRODUCTS, so they stay the same
  // whichever products already exist.
  let position = 0;
  for (const product of PRODUCTS) {
    const first = position;
    position += product.variants.length;
    if (await prisma.product.findUnique({ where: { slug: product.slug } })) {
      continue;
    }
    const attributeIds = product.attributes.map(
      (name) => attributes.get(name)!.id,
    );
    await prisma.$transaction(async (tx) => {
      await tx.product.create({
        data: {
          name: product.name,
          slug: product.slug,
          code: product.code,
          categoryId: categoryIds.get(product.category)!,
          brandId: brandIds.get(product.brand)!,
          headline: product.headline,
          tracking: product.tracking,
          warrantyDays: product.warrantyDays,
          hasOfficialWarranty: true,
          isOnline: product.isOnline,
          purchasePoint: 10,
          attributes: {
            create: attributeIds.map((attributeId, index) => ({
              attributeId,
              sortOrder: index + 1,
            })),
          },
          variants: {
            create: product.variants.map((variant, index) => {
              const values = Object.entries(variant.values).map(
                ([attribute, value]) => ({
                  attributeId: attributes.get(attribute)!.id,
                  id: attributes.get(attribute)!.values.get(value)!,
                  value,
                }),
              );
              return {
                sku: variant.sku,
                barcode: ean13(
                  `880123${String(first + index + 1).padStart(6, '0')}`,
                ),
                name: variantName(values, attributeIds),
                signature: variantSignature(values.map((v) => v.id)),
                sortOrder: index + 1,
                values: {
                  create: values.map((v) => ({ attributeValueId: v.id })),
                },
                price: {
                  create: {
                    maxRetailPrice: new Prisma.Decimal(variant.mrp),
                    retailPrice: variant.retail ?? null,
                    dealerPrice: variant.dealer ?? null,
                    b2bPrice: variant.b2b ?? null,
                    discountPercent: variant.discountPercent ?? null,
                    discountFixed: variant.discountFixed ?? null,
                  },
                },
              };
            }),
          },
        },
      });
    });
    created += 1;
  }
  console.log(`[SEED] Catalog: ${created} demo product(s) created.`);
}
