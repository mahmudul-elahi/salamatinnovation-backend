import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction, type Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { CatalogEvent } from '../catalog/catalog.events.js';

export interface ProductRef {
  id: string;
  name: string;
}

/**
 * What every product content service needs: the product (404 when it is
 * missing or deleted), an audit entry on the product for a content change,
 * and the "product changed" event for the storefront.
 */
@Injectable()
export class ProductContentSupport {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  async product(
    id: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<ProductRef> {
    const product = await db.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true, name: true },
    });
    if (!product) throw new NotFoundException('Product not found.');
    return product;
  }

  /** Records a content change on the product's audit trail. */
  async recordChange(
    tx: Prisma.TransactionClient,
    product: ProductRef,
    before: AuditSnapshot,
    after: AuditSnapshot,
  ): Promise<void> {
    await this.audit.record(
      {
        entityType: AuditEntity.Product,
        entityId: product.id,
        entityLabel: product.name,
        action: AuditAction.UPDATED,
        before,
        after,
      },
      tx,
    );
  }

  changed(productId: string): void {
    this.events.emit(CatalogEvent.ProductChanged, { productId });
  }
}
