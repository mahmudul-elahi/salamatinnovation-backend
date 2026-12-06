import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { PaymentDirection, type Prisma } from '@prisma/client';
import { isUUID } from 'class-validator';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { LookupItem, LookupRequest } from '../lookups/lookup-kind.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import { LedgersService } from './services/ledgers.service.js';
import { advanceBalance } from './services/contact-accounts.js';

const ROLES = ['customer', 'supplier'] as const;

/**
 * `GET /lookups/ledger-contacts` (Laravel selected/ledger-contacts): the
 * customer or supplier to collect from or pay, with what they owe and
 * their unused advance in the branch, for users who may see balances.
 */
@Injectable()
export class AccountingLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
    private readonly ledgers: LedgersService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      kind: 'ledger-contacts',
      description:
        'Customers or suppliers (role), with their balance and unused advance in the branch (branchId, else the selected one) when you may see ledgers or take payments',
      filters: {
        role: 'customer or supplier',
        branchId: 'Branch ID',
      },
      find: (request) => this.find(request),
    });
  }

  private async find(request: LookupRequest): Promise<LookupItem[]> {
    const { search, limit, ids, filters, scope, user } = request;
    const role = filters['role'];
    if (role && !(ROLES as readonly string[]).includes(role)) {
      throw new BadRequestException('role must be customer or supplier.');
    }
    const branchId = filters['branchId'] ?? scope.branchId ?? null;
    if (branchId && !isUUID(branchId)) {
      throw new BadRequestException('branchId must be a UUID.');
    }
    if (branchId && !scope.canAccess(branchId)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    const where: Prisma.ContactWhereInput = {
      deletedAt: null,
      ...(role === 'customer' && { isCustomer: true }),
      ...(role === 'supplier' && {
        OR: [{ isSupplier: true }, { isUsedSeller: true }],
      }),
      ...(ids
        ? { id: { in: ids } }
        : search && {
            AND: [
              {
                OR: [
                  { name: { contains: search, mode: 'insensitive' } },
                  { businessName: { contains: search, mode: 'insensitive' } },
                  { phone: { contains: search } },
                ],
              },
            ],
          }),
    };
    const contacts = await this.prisma.contact.findMany({
      where,
      select: {
        id: true,
        name: true,
        businessName: true,
        phone: true,
        isCustomer: true,
        isSupplier: true,
        isUsedSeller: true,
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    const showBalances =
      branchId !== null &&
      (hasPermission(user, 'ledgers:read') ||
        hasPermission(user, 'payments:receive') ||
        hasPermission(user, 'payments:send'));
    return Promise.all(
      contacts.map(async (contact) => {
        const item: LookupItem = {
          ...contact,
          label: contact.businessName
            ? `${contact.name} (${contact.businessName})`
            : contact.name,
        };
        if (!showBalances || branchId === null) return item;
        const filter = {
          contactId: contact.id,
          branches: { all: false as const, ids: [branchId] },
          from: null,
          to: null,
        };
        const [balances, customerAdvance, supplierAdvance] = await Promise.all([
          this.ledgers.balances(filter),
          advanceBalance(
            this.prisma,
            contact.id,
            branchId,
            PaymentDirection.IN,
          ),
          advanceBalance(
            this.prisma,
            contact.id,
            branchId,
            PaymentDirection.OUT,
          ),
        ]);
        return {
          ...item,
          balance: balances.balance,
          receivable: balances.receivable,
          payable: balances.payable,
          customerAdvance: customerAdvance.toFixed(2),
          supplierAdvance: supplierAdvance.toFixed(2),
        };
      }),
    );
  }
}
