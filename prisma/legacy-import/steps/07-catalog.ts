import { randomUUID } from 'node:crypto';
import {
  ProductDisplayFlag,
  ProductStatus,
  TrackingMode,
  type Prisma,
} from '@prisma/client';
import {
  freeSlug,
  normalizeTags,
  slugify,
  variantName,
  variantSignature,
} from '../../../src/modules/catalog/catalog-text.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';

/** Laravel ProductStatusEnum 5-8, kept in products.a_status. */
const DISPLAY_FLAGS: Record<string, ProductDisplayFlag> = {
  '5': ProductDisplayFlag.SLIDER,
  '6': ProductDisplayFlag.NEW_ARRIVAL,
  '7': ProductDisplayFlag.COMING_SOON,
  '8': ProductDisplayFlag.FEATURED,
};

/** A Laravel row anything was ever bought, sold, ordered or serialised against. */
const USED = (column: string) => `
  SELECT DISTINCT ${column} AS id FROM product_serials WHERE ${column} IS NOT NULL
  UNION SELECT DISTINCT ${column} FROM sale_items WHERE ${column} IS NOT NULL
  UNION SELECT DISTINCT ${column} FROM purchase_items WHERE ${column} IS NOT NULL
  UNION SELECT DISTINCT ${column} FROM order_lists WHERE ${column} IS NOT NULL AND deleted_at IS NULL
  UNION SELECT DISTINCT ${column} FROM order_confirmation_items WHERE ${column} IS NOT NULL`;

/** Money as a string, or null for nothing/zero. */
const money = (v: unknown): string | null =>
  v === null || v === undefined || !(Number(v) > 0) ? null : String(v);

const tags = (v: unknown): string[] => {
  const list = normalizeTags(text(v) ?? '');
  return Array.isArray(list)
    ? (list as string[]).map((t) => t.slice(0, 100))
    : [];
};

/**
 * The catalog: categories (Laravel's sub_categories are all deleted and are
 * left out), brands, attributes and their values (Laravel `colors` give the
 * colour values their hex), products, their attributes, variants and
 * prices. Every Laravel unit had a serial (one was generated when there was
 * no IMEI), so every product is SERIAL. Deleted products and variants are
 * kept only when something was bought, sold or serialised against them
 * (as deleted / inactive), so history can point at them. Images come with
 * the media step; specs, care plans, gifts and SEO with product-content.
 */
export const catalogStep: ImportStep = {
  name: 'catalog',
  description: 'categories, brands, attributes, products, variants, prices',
  async run(ctx) {
    const usedProducts = await idSet(ctx, USED('product_id'));
    const usedVariants = await idSet(ctx, USED('product_variant_id'));
    await categories(ctx, usedProducts);
    await brands(ctx);
    await attributes(ctx, usedVariants);
    await products(ctx, usedProducts, usedVariants);
  },
};

async function idSet(
  { legacy }: ImportContext,
  sql: string,
): Promise<Set<number>> {
  return new Set(
    (await legacy.rows<{ id: number }>(sql)).map((r) => Number(r.id)),
  );
}

/** Existing slugs of a table, to pick free ones. */
async function slugsOf(
  prisma: ImportContext['prisma'],
  table: 'category' | 'brand' | 'product',
) {
  const rows =
    table === 'category'
      ? await prisma.category.findMany({ select: { slug: true } })
      : table === 'brand'
        ? await prisma.brand.findMany({ select: { slug: true } })
        : await prisma.product.findMany({ select: { slug: true } });
  return new Set(rows.map((r) => r.slug));
}

function pickSlug(
  taken: Set<string>,
  ...candidates: (string | null)[]
): string {
  const base = candidates.map((c) => slugify(c ?? '')).find(Boolean) ?? 'item';
  const slug = freeSlug(base, taken);
  taken.add(slug);
  return slug;
}

interface LegacyCategory {
  id: number;
  name: string;
  title: string | null;
  description: string | null;
  order: number | null;
  status: string;
  slug: string | null;
  parent_id: number | null;
  tags: string | null;
  created_at: Date | null;
  deleted_at: Date | null;
}

/** Live categories, and deleted ones a kept product still uses (inactive). */
async function categories(
  { prisma, legacy, ids, report }: ImportContext,
  usedProducts: Set<number>,
) {
  const rows = await legacy.rows<LegacyCategory>(
    'SELECT * FROM categories ORDER BY id',
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const needed = new Set<number>();
  for (const p of await legacy.rows<{
    id: number;
    category_id: number;
    deleted_at: Date | null;
  }>('SELECT id, category_id, deleted_at FROM products')) {
    if (p.deleted_at && !usedProducts.has(p.id)) continue;
    // A category and every parent above it.
    for (
      let c = byId.get(p.category_id);
      c;
      c = c.parent_id ? byId.get(c.parent_id) : undefined
    ) {
      needed.add(c.id);
    }
  }
  const keep = rows.filter((r) => !r.deleted_at || needed.has(r.id));
  report.count(
    'categories skipped (deleted, unused)',
    rows.length - keep.length,
  );

  const map = await ids.of('categories');
  const taken = await slugsOf(prisma, 'category');
  // Parents first: repeat until every kept row is in.
  let pending = keep.filter((r) => !map.has(String(r.id)));
  while (pending.length) {
    const next: LegacyCategory[] = [];
    for (const c of pending) {
      const parentId = c.parent_id ? map.get(String(c.parent_id)) : null;
      if (c.parent_id && !parentId) {
        if (byId.has(c.parent_id) && keep.some((k) => k.id === c.parent_id)) {
          next.push(c);
          continue;
        }
        report.problem('Category whose parent is gone: made top-level', c.name);
      }
      const row = await prisma.category.create({
        data: {
          parentId: parentId ?? null,
          name: text(c.name, 255) ?? `Category ${c.id}`,
          slug: pickSlug(taken, c.slug, c.name),
          title: text(c.title, 255),
          description: text(c.description),
          tags: tags(c.tags),
          sortOrder: Number(c.order ?? 0),
          isActive: !c.deleted_at && c.status === '1',
          createdAt: date(c.created_at) ?? undefined,
        },
      });
      await ids.set('categories', c.id, row.id);
      if (c.deleted_at) {
        report.problem(
          'Deleted category kept (inactive): products still use it',
          c.name,
        );
      }
      report.count('categories');
    }
    if (next.length === pending.length) {
      throw new Error(
        `Category tree has a loop: ${next.map((c) => c.id).join(', ')}`,
      );
    }
    pending = next;
  }
  const subUsed = await legacy.rows<{ n: string }>(
    'SELECT COUNT(*) n FROM products WHERE sub_category_id IS NOT NULL AND deleted_at IS NULL',
  );
  if (Number(subUsed[0]?.n)) {
    report.problem(
      'Sub-categories are all deleted in Laravel: products keep their category',
      `${subUsed[0]!.n} live product(s) had a sub-category`,
    );
  }
}

/** Live brands (no deleted one is used by a product). */
async function brands({ prisma, legacy, ids, report }: ImportContext) {
  const map = await ids.of('brands');
  const taken = await slugsOf(prisma, 'brand');
  const byName = new Map(
    (await prisma.brand.findMany({ select: { id: true, name: true } })).map(
      (b) => [b.name.toLowerCase(), b.id],
    ),
  );
  const used = await idSet(
    { legacy } as ImportContext,
    'SELECT DISTINCT brand_id AS id FROM products WHERE brand_id IS NOT NULL',
  );
  for (const b of await legacy.rows<{
    id: number;
    name: string;
    tagline: string | null;
    status: string;
    order: number | null;
    slug: string | null;
    tags: string | null;
    description: string | null;
    android_app: string | null;
    ios_app: string | null;
    created_at: Date | null;
    deleted_at: Date | null;
  }>('SELECT * FROM brands ORDER BY deleted_at IS NOT NULL, id')) {
    if (map.has(String(b.id))) continue;
    const name = text(b.name, 255) ?? `Brand ${b.id}`;
    const same = byName.get(name.toLowerCase());
    if (same) {
      await ids.set('brands', b.id, same);
      if (!b.deleted_at)
        report.problem('Brand with the same name as another: merged', name);
      continue;
    }
    if (b.deleted_at && !used.has(b.id)) {
      report.count('brands skipped (deleted, unused)');
      continue;
    }
    const row = await prisma.brand.create({
      data: {
        name,
        slug: pickSlug(taken, b.slug, name),
        tagline: text(b.tagline, 255),
        description: text(b.description),
        tags: tags(b.tags),
        androidAppUrl: text(b.android_app, 255),
        iosAppUrl: text(b.ios_app, 255),
        sortOrder: Number(b.order ?? 0),
        isActive: !b.deleted_at && b.status === '1',
        createdAt: date(b.created_at) ?? undefined,
      },
    });
    byName.set(name.toLowerCase(), row.id);
    await ids.set('brands', b.id, row.id);
    report.count('brands');
  }
}

/**
 * Attributes and values. Same-named attributes ("General Information"
 * twice) become one. Deleted ones are kept when a kept variant uses them.
 */
async function attributes(
  { prisma, legacy, ids, report }: ImportContext,
  usedVariants: Set<number>,
) {
  // Values a kept variant has: live variants, and used deleted ones.
  const neededValues = new Set(
    (
      await legacy.rows<{ id: number; variant: number; deleted: number }>(
        `SELECT DISTINCT x.attribute_value_id id, v.id variant, v.deleted_at IS NOT NULL deleted
         FROM variant_attribute_values x JOIN product_variants v ON v.id = x.product_variant_id`,
      )
    )
      .filter((r) => !Number(r.deleted) || usedVariants.has(Number(r.variant)))
      .map((r) => Number(r.id)),
  );
  const hex = new Map(
    (
      await legacy.rows<{ color_name: string; color_code: string | null }>(
        'SELECT color_name, color_code FROM colors WHERE deleted_at IS NULL',
      )
    ).map((c) => [c.color_name.trim().toLowerCase(), c.color_code]),
  );
  const values = await legacy.rows<{
    id: number;
    attribute_id: number;
    value: string;
    deleted_at: Date | null;
  }>(
    'SELECT id, attribute_id, value, deleted_at FROM attribute_values ORDER BY id',
  );

  const attrMap = await ids.of('attributes');
  const byName = new Map(
    (await prisma.attribute.findMany({ select: { id: true, name: true } })).map(
      (a) => [a.name.toLowerCase(), a.id],
    ),
  );
  for (const a of await legacy.rows<{
    id: number;
    name: string;
    status: string;
    deleted_at: Date | null;
  }>('SELECT * FROM attributes ORDER BY id')) {
    if (attrMap.has(String(a.id))) continue;
    const used = values.some(
      (v) => v.attribute_id === a.id && neededValues.has(v.id),
    );
    if (a.deleted_at && !used) {
      report.count('attributes skipped (deleted, unused)');
      continue;
    }
    const name = text(a.name, 100) ?? `Attribute ${a.id}`;
    let id = byName.get(name.toLowerCase());
    if (id) {
      report.problem('Attributes with the same name: merged', name);
    } else {
      id = (
        await prisma.attribute.create({
          data: {
            name,
            isColor: /^colou?r$/i.test(name),
            isActive: !a.deleted_at && a.status === '1',
          },
        })
      ).id;
      byName.set(name.toLowerCase(), id);
      report.count('attributes');
    }
    await ids.set('attributes', a.id, id);
  }

  const valueMap = await ids.of('attribute_values');
  const existing = new Map(
    (
      await prisma.attributeValue.findMany({
        select: { id: true, attributeId: true, value: true },
      })
    ).map((v) => [`${v.attributeId}|${v.value.toLowerCase()}`, v.id]),
  );
  const order = new Map<string, number>();
  for (const v of values) {
    if (valueMap.has(String(v.id))) continue;
    const attributeId = attrMap.get(String(v.attribute_id));
    if (!attributeId || (v.deleted_at && !neededValues.has(v.id))) continue;
    const value = text(v.value, 100) ?? '-';
    const key = `${attributeId}|${value.toLowerCase()}`;
    let id = existing.get(key);
    if (!id) {
      const sortOrder = order.get(attributeId) ?? 0;
      order.set(attributeId, sortOrder + 1);
      const colorHex = hex.get(value.toLowerCase());
      id = (
        await prisma.attributeValue.create({
          data: {
            attributeId,
            value,
            colorHex:
              colorHex && /^#[0-9a-f]{6}$/i.test(colorHex)
                ? colorHex.toUpperCase()
                : null,
            sortOrder,
          },
        })
      ).id;
      existing.set(key, id);
      report.count('attribute values');
    } else {
      report.count('attribute values merged (same text)');
    }
    await ids.set('attribute_values', v.id, id);
  }
}

interface LegacyProduct {
  id: number;
  category_id: number;
  brand_id: number | null;
  product_code: string | null;
  added_by: number | null;
  product_name: string;
  headline: string | null;
  tag: string | null;
  numbering: number | null;
  slug: string | null;
  sku: string | null;
  short_description: string | null;
  long_description: string | null;
  weight: string | null;
  dimensions: string | null;
  meterials: string | null;
  other_info: string | null;
  purchase_point: number | null;
  warranty_day: number | null;
  warranty_text: string | null;
  service_warranty: string | null;
  has_official_warranty: number;
  is_chinese: number;
  is_unofficial: number;
  is_refurbished: number;
  booking_amount: number | null;
  status: string;
  is_ecommerce: number;
  a_status: string;
  created_at: Date | null;
  deleted_at: Date | null;
}

interface LegacyVariant {
  id: number;
  product_id: number;
  sku: string;
  is_prebook: number;
  status: string;
  created_at: Date | null;
  deleted_at: Date | null;
}

interface LegacyPrice {
  product_variant_id: number;
  dealer_price: string | null;
  retail_price: string | null;
  b2b_price: string | null;
  max_retail_price: string | null;
  discount_percent: number | null;
  discount_fixed: number | null;
}

async function products(
  { prisma, legacy, ids, report }: ImportContext,
  usedProducts: Set<number>,
  usedVariants: Set<number>,
) {
  const group = <T, K>(rows: T[], key: (r: T) => K) => {
    const m = new Map<K, T[]>();
    for (const r of rows) m.set(key(r), [...(m.get(key(r)) ?? []), r]);
    return m;
  };
  const variantsOf = group(
    await legacy.rows<LegacyVariant>(
      'SELECT * FROM product_variants ORDER BY id',
    ),
    (v) => v.product_id,
  );
  const valuesOf = group(
    await legacy.rows<{
      product_variant_id: number;
      attribute_value_id: number;
    }>(
      'SELECT product_variant_id, attribute_value_id FROM variant_attribute_values ORDER BY id',
    ),
    (x) => x.product_variant_id,
  );
  const attrsOf = group(
    await legacy.rows<{ product_id: number; attribute_id: number }>(
      'SELECT product_id, attribute_id FROM product_attributes WHERE deleted_at IS NULL ORDER BY id',
    ),
    (x) => x.product_id,
  );
  // The live price row, else the latest.
  const priceOf = new Map<number, LegacyPrice>();
  for (const p of await legacy.rows<LegacyPrice & { live: number }>(
    'SELECT *, deleted_at IS NULL live FROM variant_prices ORDER BY deleted_at IS NULL, id',
  )) {
    priceOf.set(p.product_variant_id, p);
  }
  const regularOf = new Map(
    (
      await legacy.rows<{ product_id: number; regular_price: number }>(
        'SELECT product_id, regular_price FROM regular_prices WHERE deleted_at IS NULL',
      )
    ).map((r) => [r.product_id, r.regular_price]),
  );
  // Laravel kept the MRP on each serial too: the latest one, per variant.
  const serialMrp = new Map(
    (
      await legacy.rows<{ v: number; mrp: string }>(
        `SELECT s.product_variant_id v, s.max_retail_price mrp FROM product_serials s
         JOIN (SELECT product_variant_id, MAX(id) id FROM product_serials
               WHERE max_retail_price > 0 GROUP BY product_variant_id) l ON l.id = s.id`,
      )
    ).map((r) => [r.v, r.mrp]),
  );

  const productMap = await ids.of('products');
  const categoryMap = await ids.of('categories');
  const brandMap = await ids.of('brands');
  const attrMap = await ids.of('attributes');
  const valueMap = await ids.of('attribute_values');
  const userMap = await ids.of('users');
  const taken = await slugsOf(prisma, 'product');
  const skus = new Set(
    (await prisma.productVariant.findMany({ select: { sku: true } })).map(
      (v) => v.sku,
    ),
  );
  const valueInfo = new Map(
    (
      await prisma.attributeValue.findMany({
        select: { id: true, attributeId: true, value: true },
      })
    ).map((v) => [v.id, v]),
  );

  for await (const batch of legacy.batches<LegacyProduct>('products')) {
    for (const p of batch) {
      if (productMap.has(String(p.id))) {
        report.count('products (already imported)');
        continue;
      }
      if (p.deleted_at && !usedProducts.has(p.id)) {
        report.count('products skipped (deleted, never bought or sold)');
        continue;
      }
      const name = text(p.product_name, 255) ?? `Product ${p.id}`;
      const categoryId = categoryMap.get(String(p.category_id));
      if (!categoryId) {
        report.problem('Product without a category: not imported', name);
        continue;
      }
      const brandId = p.brand_id
        ? (brandMap.get(String(p.brand_id)) ?? null)
        : null;
      if (p.brand_id && !brandId)
        report.problem('Product brand not found: left empty', name);

      // Variants kept: active ones (Laravel's edit switched old ones to
      // status 0 instead of deleting them), and any with history. A live
      // product whose variants are all switched off keeps them, inactive.
      const all = variantsOf.get(p.id) ?? [];
      const active = (v: LegacyVariant) =>
        !v.deleted_at && !p.deleted_at && v.status === '1';
      let kept = all.filter((v) => active(v) || usedVariants.has(v.id));
      if (kept.length === 0 && !p.deleted_at) {
        kept = all.filter((v) => !v.deleted_at);
      }
      // A deleted product only an order names (by product, not variant)
      // keeps one variant for the order's line.
      if (kept.length === 0 && usedProducts.has(p.id)) {
        kept = (
          all.some((v) => !v.deleted_at)
            ? all.filter((v) => !v.deleted_at)
            : all
        ).slice(0, 1);
      }
      const dropped =
        all.filter((v) => !v.deleted_at).length -
        kept.filter((v) => !v.deleted_at).length;
      if (dropped > 0)
        report.count('variants skipped (switched off, no history)', dropped);
      // Laravel let an order name a product that never had a variant: it
      // gets one plain, inactive variant for the order's lines.
      if (kept.length === 0 && usedProducts.has(p.id)) {
        kept = [
          {
            id: -p.id,
            product_id: p.id,
            sku: `LEGACY-P${p.id}`,
            is_prebook: 0,
            status: '0',
            created_at: null,
            deleted_at: null,
          },
        ];
        report.count('variants made for products ordered without one');
      }
      if (kept.length === 0) {
        report.problem('Product without variants: not imported', name);
        continue;
      }

      // Its attributes in Laravel's order, then any a variant uses besides.
      const attributeIds: string[] = [];
      const addAttr = (id: string | undefined) => {
        if (id && !attributeIds.includes(id)) attributeIds.push(id);
      };
      for (const a of attrsOf.get(p.id) ?? [])
        addAttr(attrMap.get(String(a.attribute_id)));

      const productId = randomUUID();
      const variants: Prisma.ProductVariantCreateManyInput[] = [];
      const variantValues: Prisma.VariantAttributeValueCreateManyInput[] = [];
      const prices: Prisma.VariantPriceCreateManyInput[] = [];
      const pairs: [number, string][] = [];
      const bySignature = new Map<string, string>();
      // Live variants first, so a deleted one with the same values maps to it.
      let noPrice = 0;
      // Active ones first, so an old copy with the same values maps to it.
      const rank = (v: LegacyVariant) => (active(v) ? 0 : v.deleted_at ? 2 : 1);
      kept.sort((a, b) => rank(a) - rank(b) || a.id - b.id);
      for (const v of kept) {
        const valueIds = [
          ...new Set(
            (valuesOf.get(v.id) ?? [])
              .map((x) => valueMap.get(String(x.attribute_value_id)))
              .filter((id): id is string => !!id),
          ),
        ];
        const info = valueIds.map((id) => valueInfo.get(id)!);
        for (const i of info) addAttr(i.attributeId);
        const signature = variantSignature(valueIds);
        const same = bySignature.get(signature);
        if (same) {
          if (v.id > 0) pairs.push([v.id, same]);
          report.count('variants merged (old copy with the same values)');
          if (active(v)) {
            report.problem(
              'Two active variants with the same values: merged',
              `${name}: ${v.sku}`,
            );
          }
          continue;
        }
        const id = randomUUID();
        bySignature.set(signature, id);
        if (v.id > 0) pairs.push([v.id, id]);
        let sku = text(v.sku, 100) ?? `LEGACY-V${v.id}`;
        if (skus.has(sku)) {
          const base = sku.slice(0, 95);
          let n = 2;
          while (skus.has(`${base}-${n}`)) n++;
          report.problem(
            'Variant SKU used twice: suffixed',
            `${name}: ${sku} → ${base}-${n}`,
          );
          sku = `${base}-${n}`;
        }
        skus.add(sku);
        variants.push({
          id,
          productId,
          sku,
          name: '', // set below, once the attribute order is known
          signature,
          isPreorder: v.is_prebook === 1,
          isActive: active(v),
          sortOrder: variants.length,
          createdAt: date(v.created_at) ?? undefined,
        });
        for (const valueId of valueIds)
          variantValues.push({ variantId: id, attributeValueId: valueId });

        const price = priceOf.get(v.id);
        let mrp = money(price?.max_retail_price);
        if (!mrp) {
          mrp = money(regularOf.get(p.id)) ?? money(serialMrp.get(v.id));
          if (mrp)
            report.count('variant MRP taken from the product or serial price');
          else if (active(v)) noPrice++;
        }
        prices.push({
          variantId: id,
          maxRetailPrice: mrp ?? '0',
          retailPrice: money(price?.retail_price),
          dealerPrice: money(price?.dealer_price),
          b2bPrice: money(price?.b2b_price),
          discountPercent: money(price?.discount_percent),
          discountFixed: money(price?.discount_fixed),
        });
      }
      if (noPrice) {
        report.problem(
          'Active variants without an MRP in Laravel: saved as 0, set their price',
          `${name}: ${noPrice} variant(s)`,
        );
      }
      for (const row of variants) {
        const vals = variantValues
          .filter((x) => x.variantId === row.id)
          .map((x) => valueInfo.get(x.attributeValueId)!);
        row.name = variantName(vals, attributeIds).slice(0, 255);
      }

      const flag = DISPLAY_FLAGS[p.a_status];
      let sku = text(p.sku);
      if (sku && sku.length > 100) {
        report.problem('Product SKU longer than 100: cut', `${name}: ${sku}`);
        sku = sku.slice(0, 100);
      }
      await prisma.$transaction([
        prisma.product.create({
          data: {
            id: productId,
            name,
            slug: pickSlug(taken, p.slug, name),
            code: text(p.product_code, 100),
            sku,
            categoryId,
            brandId,
            headline: text(p.headline, 255),
            shortDescription: text(p.short_description),
            description: text(p.long_description),
            tags: tags(p.tag),
            weight: text(p.weight, 100),
            dimensions: text(p.dimensions, 100),
            materials: text(p.meterials, 255),
            otherInfo: text(p.other_info),
            tracking: TrackingMode.SERIAL,
            status:
              p.status === '1' ? ProductStatus.ACTIVE : ProductStatus.INACTIVE,
            displayFlags: flag ? [flag] : [],
            isOnline: p.is_ecommerce === 1 && !p.deleted_at,
            isChinese: p.is_chinese === 1,
            isUnofficial: p.is_unofficial === 1,
            isRefurbished: p.is_refurbished === 1,
            hasOfficialWarranty: p.has_official_warranty === 1,
            warrantyDays: p.warranty_day ? Number(p.warranty_day) : null,
            warrantyText: text(p.warranty_text),
            serviceWarranty: text(p.service_warranty, 190),
            purchasePoint: Math.max(0, Number(p.purchase_point ?? 0)),
            bookingAmount: money(p.booking_amount),
            sortNumber: p.numbering === null ? null : Number(p.numbering),
            createdById: p.added_by
              ? (userMap.get(String(p.added_by)) ?? null)
              : null,
            deletedAt: date(p.deleted_at),
            createdAt: date(p.created_at) ?? undefined,
          },
        }),
        prisma.productAttribute.createMany({
          data: attributeIds.map((attributeId, sortOrder) => ({
            productId,
            attributeId,
            sortOrder,
          })),
        }),
        prisma.productVariant.createMany({ data: variants }),
        prisma.variantAttributeValue.createMany({ data: variantValues }),
        prisma.variantPrice.createMany({ data: prices }),
      ]);
      await ids.set('products', p.id, productId);
      await ids.setMany('product_variants', pairs);
      report.count(
        p.deleted_at ? 'products (deleted, kept for history)' : 'products',
      );
      report.count('variants', variants.length);
    }
  }
}
