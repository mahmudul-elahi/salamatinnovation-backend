import { randomUUID } from 'node:crypto';
import {
  AdjustmentType,
  ApprovalStatus,
  ReviewStatus,
  WarrantyRequestStatus,
} from '@prisma/client';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import { formatDocumentNumber } from '../../../src/modules/document-sequences/document-types.js';
import { normalizeSerial } from '../../../src/modules/inventory/ledger/serials.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { areaIdOf } from '../lib/areas.js';
import { raiseSequence } from '../lib/sequences.js';

/** Laravel StatusEnum → a warranty request's status. */
const REQUEST_STATUS: Record<string, WarrantyRequestStatus> = {
  '3': WarrantyRequestStatus.REJECTED,
  '4': WarrantyRequestStatus.RESOLVED,
  '5': WarrantyRequestStatus.PROCESSING,
};
/** Laravel StatusEnum → a review's status. */
const REVIEW: Record<string, ReviewStatus> = {
  '3': ReviewStatus.REJECTED,
  '4': ReviewStatus.APPROVED,
};

const phone = (v: unknown) =>
  normalizePhone(String(v ?? '')) ?? text(v, 20) ?? '-';

/**
 * After-sales: warranty requests from the website (Laravel claims; its
 * `others` goes into the message), product verifications (a "claimed" one
 * is approved; upazila and union are dropped), warranty claims on sold
 * units, linked to their sale line, and the damage records Laravel left as
 * drafts, as draft damage adjustments to approve or cancel (Laravel never
 * approved one, so stock is unaffected). Attachments come with the media
 * step.
 */
export const afterSalesStep: ImportStep = {
  name: 'after-sales',
  description:
    'warranty requests and claims, product verifications, damage drafts',
  async run(ctx) {
    await requests(ctx);
    await verifications(ctx);
    await claims(ctx);
    await damage(ctx);
  },
};

async function requests({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('claims');
  const products = await ids.of('products');
  const names = new Map(
    (await prisma.product.findMany({ select: { id: true, name: true } })).map(
      (p) => [p.id, p.name],
    ),
  );
  let top = 0;
  for (const c of await legacy.rows<Record<string, any>>(
    'SELECT * FROM claims WHERE deleted_at IS NULL ORDER BY id',
  )) {
    top = Math.max(top, c.id);
    if (done.has(String(c.id))) continue;
    const productId = c.product_id
      ? products.get(String(c.product_id))
      : undefined;
    const message = [
      text(c.message),
      text(c.others) && `Other details: ${text(c.others)}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    const day = date(c.created_at) ?? new Date();
    const row = await prisma.warrantyRequest.create({
      data: {
        number: formatDocumentNumber(
          'WARRANTY_REQUEST',
          c.id,
          day,
          'Asia/Dhaka',
        ),
        numberValue: c.id,
        name: text(c.name, 191) ?? '-',
        phone: phone(c.phone),
        productName: productId
          ? (names.get(productId)?.slice(0, 255) ?? null)
          : null,
        message: message || '-',
        status:
          REQUEST_STATUS[String(c.status)] ?? WarrantyRequestStatus.PENDING,
        createdAt: day,
      },
    });
    await ids.set('claims', c.id, row.id);
    report.count('warranty requests');
  }
  await raiseSequence(prisma, 'WARRANTY_REQUEST', top);
}

async function verifications({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('product_verifies');
  const products = await ids.of('products');
  const areas = new Map(
    (
      await prisma.area.findMany({ select: { id: true, districtId: true } })
    ).map((a) => [a.id, a.districtId]),
  );
  const data = [];
  const pairs: [number, string][] = [];
  for (const v of await legacy.rows<Record<string, any>>(
    'SELECT * FROM product_verifies WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(v.id))) continue;
    const id = randomUUID();
    const mergedId = areaIdOf(v.area_id);
    const areaId = mergedId && areas.has(mergedId) ? mergedId : null;
    data.push({
      id,
      name: text(v.name, 191) ?? '-',
      phone: phone(v.phone),
      email: text(v.email, 191),
      productId: v.product_id
        ? (products.get(String(v.product_id)) ?? null)
        : null,
      barcode: text(v.barcode_number, 191),
      shopName: text(v.shope_name, 191),
      address: text(v.address, 1000),
      postcode: text(v.postcode, 20),
      areaId,
      districtId: areaId ? (areas.get(areaId) ?? null) : null,
      status:
        v.claimed === 1
          ? ReviewStatus.APPROVED
          : (REVIEW[String(v.status)] ?? ReviewStatus.PENDING),
      createdAt: date(v.created_at) ?? undefined,
    });
    pairs.push([v.id, id]);
  }
  await prisma.productVerification.createMany({ data });
  await ids.setMany('product_verifies', pairs);
  report.count('product verifications', data.length);
}

async function claims({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('warranty_claims');
  const sales = await ids.of('sales');
  for (const c of await legacy.rows<Record<string, any>>(
    'SELECT * FROM warranty_claims WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(c.id))) continue;
    const serial = normalizeSerial(String(c.serial_number ?? ''));
    const unit = await prisma.serialUnit.findUnique({
      where: { serial },
      select: { id: true },
    });
    if (!unit) {
      report.problem('Warranty claim on an unknown serial: skipped', serial);
      continue;
    }
    const saleId = c.sale_id ? sales.get(String(c.sale_id)) : undefined;
    const line = saleId
      ? await prisma.saleItem.findFirst({
          where: { saleId, serialUnitId: unit.id, warrantyClaim: null },
          select: { id: true },
        })
      : null;
    const row = await prisma.warrantyClaim.create({
      data: {
        serialUnitId: unit.id,
        saleItemId: line?.id ?? null,
        reason: text(c.reason) ?? '-',
        warrantyUntil: date(c.warranty_end_date),
        isWithinWarranty: c.is_within_warranty === 1,
        status: REVIEW[String(c.status)] ?? ReviewStatus.PENDING,
        createdAt: date(c.created_at) ?? undefined,
      },
    });
    await ids.set('warranty_claims', c.id, row.id);
    report.count('warranty claims');
  }
}

/** Laravel damage records, all drafts: draft damage adjustments. */
async function damage({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('damage_products');
  const branches = await ids.of('tenants');
  const users = await ids.of('users');
  const variants = await ids.of('product_variants');
  const units = await ids.of('product_serials');
  const items = await legacy.rows<Record<string, any>>(
    'SELECT * FROM damage_product_items ORDER BY id',
  );
  const serials = new Map(
    (
      await prisma.serialUnit.findMany({ select: { id: true, serial: true } })
    ).map((u) => [u.id, u.serial]),
  );
  let top = 0;
  for (const d of await legacy.rows<Record<string, any>>(
    'SELECT * FROM damage_products WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(d.id))) continue;
    if (d.status !== 'draft') {
      report.problem(
        'Damage record not a draft: not imported (stock already reflects it)',
        `#${d.id}`,
      );
      continue;
    }
    const branchId = branches.get(String(d.tenant_id));
    if (!branchId) continue;
    const lines = items
      .filter(
        (i) =>
          i.damage_product_id === d.id &&
          variants.has(String(i.product_variant_id)),
      )
      .map((i, sortOrder) => {
        const serialUnitId = i.product_serial_id
          ? (units.get(String(i.product_serial_id)) ?? null)
          : null;
        return {
          variantId: variants.get(String(i.product_variant_id))!,
          serialUnitId,
          serial: serialUnitId ? (serials.get(serialUnitId) ?? null) : null,
          quantity: serialUnitId ? 1 : Math.max(1, Number(i.quantity ?? 1)),
          sortOrder,
        };
      });
    if (lines.length === 0) continue;
    const value = d.id;
    const day = date(d.damage_date) ?? date(d.created_at)!;
    const row = await prisma.stockAdjustment.create({
      data: {
        number: formatDocumentNumber(
          'STOCK_ADJUSTMENT',
          value,
          day,
          'Asia/Dhaka',
        ),
        numberValue: value,
        branchId,
        type: AdjustmentType.DAMAGE,
        date: day,
        status: ApprovalStatus.DRAFT,
        note:
          [
            text(d.reference_no) && `Old system ${text(d.reference_no)}`,
            text(d.note),
          ]
            .filter(Boolean)
            .join(' · ') || 'Old system damage record',
        createdById: d.created_by
          ? (users.get(String(d.created_by)) ?? null)
          : null,
        createdAt: date(d.created_at) ?? undefined,
        items: { create: lines },
      },
    });
    await ids.set('damage_products', d.id, row.id);
    top = Math.max(top, value);
    report.count('damage drafts');
  }
  await raiseSequence(prisma, 'STOCK_ADJUSTMENT', top);
}
