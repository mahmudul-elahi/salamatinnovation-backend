import { BadRequestException, Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction } from '@prisma/client';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { CatalogEvent } from '../../catalog/catalog.events.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  AssignBarcodesDto,
  AssignedBarcodeDto,
  LabelDto,
  LabelItemDto,
} from '../dto/barcode.dto.js';
import { isEan13, randomInStoreEan13 } from './ean13.js';

/** Longest text a Code 128 label takes. */
const MAX_CODE128 = 80;

/** Fresh numbers tried before giving up (a clash is one in millions). */
const ATTEMPTS = 5;

/**
 * Variant barcodes: makes in-store EAN-13 numbers for variants without
 * one, and the data of their labels (Laravel product-barcode-generate,
 * barcode-single-pdf, barcode-multi-pdf for variants).
 */
@Injectable()
export class BarcodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  /** Gives every chosen variant without a barcode a new one. */
  async assign(dto: AssignBarcodesDto): Promise<AssignedBarcodeDto[]> {
    if (!dto.productId && !dto.variantIds?.length) {
      throw new BadRequestException('Give productId or variantIds.');
    }
    const variants = await this.prisma.productVariant.findMany({
      where: {
        productId: dto.productId,
        id: dto.variantIds && { in: dto.variantIds },
        product: { deletedAt: null },
      },
      select: {
        id: true,
        sku: true,
        name: true,
        barcode: true,
        productId: true,
        product: { select: { name: true } },
      },
      orderBy: [{ productId: 'asc' }, { sortOrder: 'asc' }],
    });
    if (dto.variantIds) {
      const found = new Set(variants.map((v) => v.id));
      const missing = dto.variantIds.find((id) => !found.has(id));
      if (missing) {
        throw new BadRequestException(
          dto.productId
            ? `Variant ${missing} is not a variant of this product.`
            : `Variant ${missing} not found.`,
        );
      }
    } else if (variants.length === 0) {
      throw new BadRequestException(
        'The product has no variants, or is deleted.',
      );
    }
    const result: AssignedBarcodeDto[] = [];
    for (const variant of variants) {
      if (variant.barcode) {
        result.push({
          variantId: variant.id,
          sku: variant.sku,
          barcode: variant.barcode,
          generated: false,
        });
        continue;
      }
      const barcode = await this.saveNew(variant);
      result.push({
        variantId: variant.id,
        sku: variant.sku,
        barcode,
        generated: true,
      });
    }
    for (const productId of new Set(
      variants.filter((v) => !v.barcode).map((v) => v.productId),
    )) {
      this.events.emit(CatalogEvent.ProductChanged, { productId });
    }
    return result;
  }

  /** The labels' data, in the order asked, with their copies. */
  async labels(items: LabelItemDto[]): Promise<LabelDto[]> {
    const ids = [...new Set(items.map((i) => i.variantId))];
    const variants = await this.prisma.productVariant.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        sku: true,
        name: true,
        barcode: true,
        product: { select: { name: true } },
        price: { select: { maxRetailPrice: true } },
      },
    });
    const byId = new Map(variants.map((v) => [v.id, v]));
    return items.map((item, index) => {
      const variant = byId.get(item.variantId);
      if (!variant) {
        throw new BadRequestException(
          `Label ${index + 1}: variant ${item.variantId} not found.`,
        );
      }
      const code = variant.barcode ?? variant.sku;
      const symbology = isEan13(code) ? 'ean13' : 'code128';
      if (symbology === 'code128' && !/^[\x20-\x7e]{1,80}$/.test(code)) {
        throw new BadRequestException(
          `Label ${index + 1}: ${variant.sku} needs a barcode of at most ${MAX_CODE128} plain characters; give the variant one (POST /barcodes/variants).`,
        );
      }
      return {
        variantId: variant.id,
        productName: variant.product.name,
        variantName: variant.name,
        sku: variant.sku,
        code,
        symbology,
        maxRetailPrice: moneyText(variant.price?.maxRetailPrice),
        copies: item.copies ?? 1,
      };
    });
  }

  /** Saves a fresh number, trying again on the rare clash. */
  private async saveNew(variant: {
    id: string;
    sku: string;
    name: string;
    product: { name: string };
  }): Promise<string> {
    for (let attempt = 1; ; attempt++) {
      const barcode = randomInStoreEan13();
      try {
        await this.prisma.$transaction(async (tx) => {
          // Only while it still has none: a parallel request may have set it.
          const updated = await tx.productVariant.updateMany({
            where: { id: variant.id, barcode: null },
            data: { barcode },
          });
          if (updated.count === 0) return;
          await this.audit.record(
            {
              entityType: AuditEntity.ProductVariant,
              entityId: variant.id,
              entityLabel:
                `${variant.sku} ${variant.product.name} ${variant.name}`.trim(),
              action: AuditAction.UPDATED,
              before: { barcode: null },
              after: { barcode },
            },
            tx,
          );
        });
        const saved = await this.prisma.productVariant.findUniqueOrThrow({
          where: { id: variant.id },
          select: { barcode: true },
        });
        return saved.barcode!;
      } catch (err) {
        if (isUniqueViolation(err) && attempt < ATTEMPTS) continue;
        throw err;
      }
    }
  }
}
