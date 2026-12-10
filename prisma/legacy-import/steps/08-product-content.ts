import { randomUUID } from 'node:crypto';
import { SeoEntityType, type Prisma } from '@prisma/client';
import { normalizeTags } from '../../../src/modules/catalog/catalog-text.js';
import { specKey } from '../../../src/modules/product-content/services/spec-groups.service.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';

/** Laravel morph types of the rows SEO is kept for. */
const SEO_TYPES: Record<string, { type: SeoEntityType; entity: string }> = {
  'App\\Models\\Pos\\Product\\Product': {
    type: SeoEntityType.PRODUCT,
    entity: 'products',
  },
  'Pos/Product': { type: SeoEntityType.PRODUCT, entity: 'products' },
  'App\\Models\\Landlord\\Category\\Category': {
    type: SeoEntityType.CATEGORY,
    entity: 'categories',
  },
  'App\\Models\\Landlord\\Brand\\Brand': {
    type: SeoEntityType.BRAND,
    entity: 'brands',
  },
};

/**
 * What a product page shows besides its prices: specification groups and
 * each product's specification rows, care plans, gift rules, and SEO (meta
 * tags and long descriptions: Laravel's shared row becomes storefront "",
 * a shop's own row that shop's). Runs after the catalog.
 */
export const productContentStep: ImportStep = {
  name: 'product-content',
  description: 'specifications, care plans, gifts, SEO',
  async run(ctx) {
    await specs(ctx);
    await carePlans(ctx);
    await gifts(ctx);
    await seo(ctx);
  },
};

async function specs({ prisma, legacy, ids, report }: ImportContext) {
  const groups = await legacy.rows<{
    id: number;
    name: string;
    parent_id: number | null;
  }>(
    'SELECT id, name, parent_id FROM specification_groups ORDER BY parent_id IS NOT NULL, id',
  );
  const map = await ids.of('specification_groups');
  const byKey = new Map(
    (
      await prisma.specGroup.findMany({ select: { id: true, uniqueKey: true } })
    ).map((g) => [g.uniqueKey, g.id]),
  );
  const order = new Map<string, number>();
  for (const g of groups) {
    if (map.has(String(g.id))) continue;
    const parentId = g.parent_id
      ? (map.get(String(g.parent_id)) ?? null)
      : null;
    if (g.parent_id && !parentId) {
      report.problem('Specification item whose group is gone: skipped', g.name);
      continue;
    }
    const name = text(g.name, 255) ?? '-';
    const uniqueKey = specKey(parentId, name);
    let id = byKey.get(uniqueKey);
    if (id) {
      report.count('specification groups merged (same name)');
    } else {
      const sortOrder = order.get(parentId ?? '') ?? 0;
      order.set(parentId ?? '', sortOrder + 1);
      id = (
        await prisma.specGroup.create({
          data: { parentId, name, uniqueKey, sortOrder },
        })
      ).id;
      byKey.set(uniqueKey, id);
      report.count(parentId ? 'specification items' : 'specification groups');
    }
    await ids.set('specification_groups', g.id, id);
  }

  // A product's rows, unless it already has some (a second run).
  const products = await ids.of('products');
  const done = new Set(
    (
      await prisma.productSpec.findMany({
        distinct: ['productId'],
        select: { productId: true },
      })
    ).map((s) => s.productId),
  );
  const isItem = new Set(groups.filter((g) => g.parent_id).map((g) => g.id));
  const rows: Prisma.ProductSpecCreateManyInput[] = [];
  const order2 = new Map<string, number>();
  for await (const batch of legacy.batches<{
    id: number;
    product_id: number;
    parent_id: number | null;
    sub_id: number | null;
    details: string | null;
    created_at: Date | null;
  }>('product_specifications')) {
    for (const s of batch) {
      const productId = products.get(String(s.product_id));
      if (!productId || done.has(productId)) continue;
      const details = text(s.details);
      // A row named by its item only: the item's own group is the group.
      let groupLegacy = s.parent_id;
      if (!groupLegacy && s.sub_id) {
        groupLegacy = groups.find((g) => g.id === s.sub_id)?.parent_id ?? null;
      }
      const groupId = groupLegacy ? map.get(String(groupLegacy)) : undefined;
      const itemId =
        s.sub_id && isItem.has(s.sub_id)
          ? map.get(String(s.sub_id))
          : undefined;
      if (!details || !groupId) {
        report.count('specification rows skipped (empty or no group)');
        continue;
      }
      const sortOrder = order2.get(productId) ?? 0;
      order2.set(productId, sortOrder + 1);
      rows.push({
        id: randomUUID(),
        productId,
        groupId,
        itemId: itemId ?? null,
        details,
        sortOrder,
        createdAt: date(s.created_at) ?? undefined,
      });
    }
  }
  for (let i = 0; i < rows.length; i += 2000) {
    await prisma.productSpec.createMany({ data: rows.slice(i, i + 2000) });
  }
  report.count('specification rows', rows.length);
}

async function carePlans({ prisma, legacy, ids, report }: ImportContext) {
  const map = await ids.of('cares');
  for (const c of await legacy.rows<{
    id: number;
    name: string;
    value: string;
    created_at: Date | null;
    deleted_at: Date | null;
  }>('SELECT * FROM cares ORDER BY id')) {
    if (map.has(String(c.id))) continue;
    const name = text(c.name, 255) ?? `Care plan ${c.id}`;
    const row = await prisma.carePlan.upsert({
      where: { name },
      create: {
        name,
        percent: String(c.value ?? '0'),
        isActive: !c.deleted_at,
        createdAt: date(c.created_at) ?? undefined,
      },
      update: {},
    });
    await ids.set('cares', c.id, row.id);
    report.count('care plans');
  }
  const products = await ids.of('products');
  const data: Prisma.ProductCarePlanCreateManyInput[] = [];
  const order = new Map<string, number>();
  for (const pc of await legacy.rows<{ product_id: number; care_id: number }>(
    'SELECT product_id, care_id FROM product_cares WHERE deleted_at IS NULL ORDER BY id',
  )) {
    const productId = products.get(String(pc.product_id));
    const carePlanId = map.get(String(pc.care_id));
    if (!productId || !carePlanId) continue;
    const sortOrder = order.get(productId) ?? 0;
    order.set(productId, sortOrder + 1);
    data.push({ productId, carePlanId, sortOrder });
  }
  const { count } = await prisma.productCarePlan.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('product care plans', count);
}

/** Gift rules of products (pre-owned ones come with the online store). */
async function gifts({ prisma, legacy, ids, report }: ImportContext) {
  const products = await ids.of('products');
  const variants = await ids.of('product_variants');
  const items = await legacy.rows<{
    gift_product_id: number;
    product_id: number;
    product_variant_id: number | null;
    qty: number;
  }>(
    'SELECT * FROM gift_product_variants WHERE deleted_at IS NULL ORDER BY id',
  );
  for (const g of await legacy.rows<{
    id: number;
    product_id: number | null;
    is_active: number;
    created_at: Date | null;
  }>(
    'SELECT * FROM gift_products WHERE deleted_at IS NULL AND product_id IS NOT NULL ORDER BY id',
  )) {
    if (await ids.get('gift_products', g.id)) continue;
    const productId = products.get(String(g.product_id));
    if (!productId) {
      report.problem(
        'Gift rule of a product not imported: skipped',
        `gift_products #${g.id}`,
      );
      continue;
    }
    if (await prisma.giftRule.findUnique({ where: { productId } })) {
      report.problem(
        'Second gift rule for one product: skipped',
        `gift_products #${g.id}`,
      );
      continue;
    }
    const seen = new Set<string>();
    const data: Prisma.GiftRuleItemCreateWithoutGiftRuleInput[] = [];
    for (const i of items.filter((i) => i.gift_product_id === g.id)) {
      const giftProduct = products.get(String(i.product_id));
      const variantId = i.product_variant_id
        ? (variants.get(String(i.product_variant_id)) ?? null)
        : null;
      const key = `${giftProduct}|${variantId}`;
      if (!giftProduct || seen.has(key)) continue;
      seen.add(key);
      data.push({
        product: { connect: { id: giftProduct } },
        ...(variantId ? { variant: { connect: { id: variantId } } } : {}),
        quantity: Math.max(1, Number(i.qty ?? 1)),
        sortOrder: data.length,
      });
    }
    const row = await prisma.giftRule.create({
      data: {
        productId,
        isActive: g.is_active === 1,
        createdAt: date(g.created_at) ?? undefined,
        items: { create: data },
      },
    });
    await ids.set('gift_products', g.id, row.id);
    report.count('gift rules');
  }
}

async function seo({ prisma, legacy, ids, report }: ImportContext) {
  interface Meta {
    storefrontId: string;
    entityType: SeoEntityType;
    entityId: string;
    metaTitle?: string | null;
    metaDescription?: string | null;
    tags?: string[];
    longDescription?: string | null;
  }
  const rows = new Map<string, Meta>();
  const branches = await ids.of('tenants');
  const target = async (type: string, id: number, tenant: number | null) => {
    const kind = SEO_TYPES[type];
    if (!kind) return null;
    const entityId = await ids.get(kind.entity, id);
    if (!entityId) return null;
    const storefrontId = tenant ? (branches.get(String(tenant)) ?? null) : '';
    if (storefrontId === null) return null;
    const key = `${storefrontId}|${kind.type}|${entityId}`;
    let row = rows.get(key);
    if (!row) {
      row = { storefrontId, entityType: kind.type, entityId };
      rows.set(key, row);
    }
    return row;
  };
  for (const s of await legacy.rows<{
    model_type: string;
    model_id: number;
    tenant_id: number | null;
    title: string | null;
    description: string | null;
    tags: string | null;
  }>('SELECT * FROM seo ORDER BY id')) {
    const title = text(s.title, 255);
    const description = text(s.description);
    const tags = normalizeTags(text(s.tags) ?? '') as string[];
    if (!title && !description && tags.length === 0) continue;
    const row = await target(s.model_type, s.model_id, s.tenant_id);
    if (!row) continue;
    row.metaTitle = title;
    row.metaDescription = description;
    row.tags = tags.map((t) => t.slice(0, 100));
  }
  for (const d of await legacy.rows<{
    model_type: string;
    model_id: number;
    tenant_id: number | null;
    description: string | null;
  }>('SELECT * FROM long_descriptions ORDER BY id')) {
    const html = text(d.description);
    if (!html) continue;
    const row = await target(d.model_type, d.model_id, d.tenant_id);
    if (row) row.longDescription = html;
  }
  const { count } = await prisma.seoMeta.createMany({
    data: [...rows.values()],
    skipDuplicates: true,
  });
  report.count('SEO rows', count);
}
