import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ContactStatus } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../database/prisma.service.js';
import { GeoService } from '../geo/geo.service.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import type { LookupRequest } from '../lookups/lookup-kind.js';
import type { ContactRole } from './contact-types.js';
import { contactWhere } from './contacts.service.js';

/**
 * Lookups `contacts`, `customers` and `suppliers` (Laravel
 * `selected/contacts`, `selected/customers`, `selected/suppliers`): active
 * contacts by name, business name or phone, with what a picker shows.
 */
@Injectable()
export class ContactsLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
    private readonly geo: GeoService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      kind: 'contacts',
      description: 'Active contacts by name, business name or phone',
      find: (request) => this.find(request),
    });
    this.registry.register({
      kind: 'customers',
      description: 'Active customers by name, business name or phone',
      find: (request) => this.find(request, 'customer'),
    });
    this.registry.register({
      kind: 'suppliers',
      description:
        'Active suppliers by name, business name or phone; branchId: those serving the branch',
      filters: { branchId: 'Branch ID' },
      find: (request) => {
        const branchId = request.filters.branchId;
        if (branchId && !isUUID(branchId)) {
          throw new BadRequestException('branchId must be a UUID.');
        }
        return this.find(request, 'supplier', branchId);
      },
    });
  }

  private async find(
    { search, limit, ids }: LookupRequest,
    role?: ContactRole,
    branchId?: string,
  ) {
    const rows = await this.prisma.contact.findMany({
      where: ids
        ? { id: { in: ids } }
        : {
            ...contactWhere({ search, role, branchId }),
            status: ContactStatus.ACTIVE,
          },
      select: {
        id: true,
        name: true,
        businessName: true,
        phone: true,
        address: true,
        countryId: true,
        districtId: true,
        areaId: true,
        postcode: true,
        isCustomer: true,
        isSupplier: true,
      },
      orderBy: { name: 'asc' },
      take: limit,
    });
    return Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        label: row.businessName
          ? `${row.name} (${row.businessName})`
          : row.name,
        name: row.name,
        businessName: row.businessName,
        phone: row.phone,
        address: await this.geo.addressLine({ ...row, street: row.address }),
        isCustomer: row.isCustomer,
        isSupplier: row.isSupplier,
      })),
    );
  }
}
