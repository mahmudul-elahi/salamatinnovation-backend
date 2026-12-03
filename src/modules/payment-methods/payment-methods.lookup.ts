import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import { usableIn } from './payment-methods.service.js';

/** `GET /lookups/payment-methods`: what the till offers. */
@Injectable()
export class PaymentMethodsLookup implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
    private readonly images: PublicImagesService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      kind: 'payment-methods',
      description:
        'Active payment methods usable in a branch (branchId, else the selected one; else all), cash first',
      filters: { branchId: 'Branch ID' },
      find: async ({ search, limit, ids, filters, scope }) => {
        const branchId = filters.branchId ?? scope.branchId ?? undefined;
        if (branchId && !isUUID(branchId)) {
          throw new BadRequestException('branchId must be a UUID.');
        }
        if (branchId && !scope.canAccess(branchId)) {
          throw new ForbiddenException('You do not work in this branch.');
        }
        const rows = await this.prisma.paymentMethod.findMany({
          where: {
            isActive: true,
            ...(branchId && usableIn(branchId)),
            ...(ids
              ? { id: { in: ids } }
              : search && {
                  name: { contains: search, mode: 'insensitive' as const },
                }),
          },
          select: {
            id: true,
            name: true,
            type: true,
            accountNo: true,
            logoFileId: true,
            directorId: true,
          },
          orderBy: [{ type: 'asc' }, { name: 'asc' }],
          take: limit,
        });
        return rows.map(({ logoFileId, ...row }) => ({
          ...row,
          label: row.name,
          logoUrl: this.images.url(logoFileId),
        }));
      },
    });
  }
}
