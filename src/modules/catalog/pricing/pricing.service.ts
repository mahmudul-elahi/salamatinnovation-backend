import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../database/prisma.service.js';
import { moneyText } from '../../../common/validation/money.js';
import type { VariantPricingDto } from '../dto/pricing.dto.js';
import {
  type CustomerType,
  type OfferDiscount,
  type PriceInput,
  priceFor,
  sellingPrice,
} from './selling-price.js';

/**
 * The running offers on some variants at a moment, best first (step 26
 * provides it). Each variant maps to the offer that applies to it.
 */
export type OfferSource = (
  variantIds: readonly string[],
  at: Date,
) => Promise<Map<string, OfferDiscount>>;

export interface PricingOptions {
  customerType?: CustomerType;
  /** When; default now (offers run for a period). */
  at?: Date;
}

/**
 * What variants sell for. POS, online orders and the storefront's search
 * documents all ask here, so the rule lives in one place (selling-price.ts).
 */
@Injectable()
export class PricingService {
  private offerSource: OfferSource | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** Called once by the offers module (step 26). */
  useOfferSource(source: OfferSource): void {
    if (this.offerSource) throw new Error('An offer source is already set');
    this.offerSource = source;
  }

  /** The offers running on these variants at `at`. */
  async offersFor(
    variantIds: readonly string[],
    at: Date = new Date(),
  ): Promise<Map<string, OfferDiscount>> {
    if (!this.offerSource || variantIds.length === 0) return new Map();
    return this.offerSource(variantIds, at);
  }

  /** Prices of the variants that have them, keyed by variant ID. */
  async forVariants(
    variantIds: readonly string[],
    { customerType = 'RETAIL', at = new Date() }: PricingOptions = {},
  ): Promise<Map<string, VariantPricingDto>> {
    const rows = await this.prisma.variantPrice.findMany({
      where: { variantId: { in: [...variantIds] } },
    });
    const offers = await this.offersFor(
      rows.map((row) => row.variantId),
      at,
    );
    return new Map(
      rows.map((row) => [
        row.variantId,
        pricingOf(
          row.variantId,
          row,
          customerType,
          offers.get(row.variantId) ?? null,
        ),
      ]),
    );
  }

  async forVariant(
    variantId: string,
    options: PricingOptions = {},
  ): Promise<VariantPricingDto> {
    const pricing = (await this.forVariants([variantId], options)).get(
      variantId,
    );
    if (!pricing) {
      throw new NotFoundException('Variant not found, or it has no price.');
    }
    return pricing;
  }
}

export function pricingOf(
  variantId: string,
  price: PriceInput,
  customerType: CustomerType,
  offer: OfferDiscount | null,
): VariantPricingDto {
  return {
    variantId,
    customerType,
    maxRetailPrice: moneyText(price.maxRetailPrice)!,
    retailPrice: moneyText(price.retailPrice),
    dealerPrice: moneyText(price.dealerPrice),
    b2bPrice: moneyText(price.b2bPrice),
    discountPercent: moneyText(price.discountPercent),
    discountFixed: moneyText(price.discountFixed),
    offer: offer
      ? {
          id: offer.offerId,
          title: offer.title,
          type: offer.type,
          amount: moneyText(offer.amount)!,
        }
      : null,
    sellingPrice: sellingPrice(price, offer).toFixed(2),
    price: priceFor(price, customerType, offer).toFixed(2),
  };
}
