import { Injectable } from '@nestjs/common';
import type { CartItem } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { toStockVariant } from '../../inventory/dto/common.dto.js';
import type { CartLineDto, WishlistLineDto } from '../dto/order.dto.js';
import { OrderCatalog, type PricedLine } from './order-catalog.service.js';

/** Carts and wishlists at today's prices, with why a line can't be ordered. */
@Injectable()
export class Carts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly catalog: OrderCatalog,
  ) {}

  async lines(
    accountIds: string[],
    onlySelected = false,
  ): Promise<{ item: CartItem; line: PricedLine }[]> {
    const items = await this.prisma.cartItem.findMany({
      where: {
        accountId: { in: accountIds },
        ...(onlySelected && { isSelected: true }),
      },
      orderBy: { createdAt: 'asc' },
    });
    const lines = await this.catalog.price(items, { online: true });
    return items.map((item, i) => ({ item, line: lines[i] }));
  }

  async cart(accountIds: string[]): Promise<CartLineDto[]> {
    return (await this.lines(accountIds)).map(({ item, line }) => ({
      ...lineDto(line),
      id: item.id,
      isSelected: item.isSelected,
    }));
  }

  async wishlist(accountIds: string[]): Promise<WishlistLineDto[]> {
    const items = await this.prisma.wishlistItem.findMany({
      where: { accountId: { in: accountIds } },
      orderBy: { createdAt: 'desc' },
    });
    const lines = await this.catalog.price(
      items.map(({ variantId }) => ({ variantId, quantity: 1 })),
      { online: true },
    );
    return lines.map((line, i) => ({
      variant: toStockVariant(line.variant),
      price: line.lineTotal.toFixed(2),
      regularPrice: line.unitPrice.toFixed(2),
      problem: line.problem,
      addedAt: items[i].createdAt,
    }));
  }

  /** The storefront accounts behind a contact. */
  async accountsOf(contactId: string): Promise<string[]> {
    const rows = await this.prisma.customerAccount.findMany({
      where: { contactId },
      select: { id: true },
    });
    return rows.map((row) => row.id);
  }
}

export const lineDto = (line: PricedLine) => ({
  variant: toStockVariant(line.variant),
  preOwnedId: line.preOwnedId,
  quantity: line.quantity,
  unitPrice: line.unitPrice.toFixed(2),
  unitDiscount: line.unitDiscount.toFixed(2),
  lineTotal: line.lineTotal.toFixed(2),
  carePlanId: line.carePlanId,
  carePlanName: line.carePlanName,
  careCharge: line.careCharge.toFixed(2),
  gift: line.gift && toStockVariant(line.gift),
  problem: line.problem,
});
