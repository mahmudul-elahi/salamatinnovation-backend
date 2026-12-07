import { Injectable, type OnModuleInit } from '@nestjs/common';
import { SystemAccount } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import type { LookupKind } from '../lookups/lookup-kind.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';

/** `expense-categories` and `income-categories` (Laravel selected/*). */
@Injectable()
export class FinanceLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
    private readonly images: PublicImagesService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      this.categories(
        'expense-categories',
        'Open expense categories',
        SystemAccount.EXPENSES,
      ),
      this.categories(
        'income-categories',
        'Open categories of income other than sales',
        SystemAccount.OTHER_INCOME,
      ),
    );
  }

  private categories(
    kind: string,
    description: string,
    group: SystemAccount,
  ): LookupKind {
    return {
      kind,
      description,
      find: async ({ search, limit, ids }) => {
        const rows = await this.prisma.account.findMany({
          where: {
            parent: { systemKey: group },
            // A closed category already chosen still shows its name.
            ...(ids
              ? { id: { in: ids } }
              : {
                  isActive: true,
                  ...(search && {
                    name: { contains: search, mode: 'insensitive' as const },
                  }),
                }),
          },
          select: { id: true, code: true, name: true, logoFileId: true },
          orderBy: { name: 'asc' },
          take: limit,
        });
        return rows.map(({ logoFileId, ...row }) => ({
          ...row,
          label: row.name,
          logoUrl: this.images.url(logoFileId),
        }));
      },
    };
  }
}
