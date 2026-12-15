import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { BranchType, type Prisma, UserKind } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PrismaService } from '../../database/prisma.service.js';
import {
  formatEmployeeCode,
  parseEmployeeCode,
} from '../employees/employee-row.js';
import { PHOTO_THUMB_SIZE } from '../employees/photo.constants.js';
import { FilesService, fileLinkSelect } from '../files/files.service.js';
import { EmployeeLookupItemDto } from './dto/lookup.dto.js';
import type { LookupItem, LookupKind, LookupRequest } from './lookup-kind.js';
import { LookupRegistry } from './lookup.registry.js';

const BRANCH_TYPES = Object.values(BranchType);

/** Names match anywhere, case aside. */
const contains = (search: string) =>
  ({ contains: search, mode: 'insensitive' }) as const;

/**
 * The lookups of steps 03-07: branches, people. Later steps register
 * theirs from their own modules (payment methods already does).
 */
@Injectable()
export class CoreLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      this.branches('branches', 'Active branches you work in', undefined, {
        type: `One of ${BRANCH_TYPES.join(', ')}`,
      }),
      this.branches(
        'stores',
        'Active shops you work in (Laravel selected/shops)',
        BranchType.STORE,
      ),
      this.branches(
        'warehouses',
        'Every active warehouse (stock can be sent to any)',
        BranchType.WAREHOUSE,
        {},
        true,
      ),
      this.branches(
        'online-stores',
        'Every active online store (Laravel selected/ecommerces)',
        BranchType.ONLINE,
        {},
        true,
      ),
      {
        kind: 'employees',
        item: EmployeeLookupItemDto,
        description:
          'Active employees of one branch, e.g. the seller of a sale: the branch in branchId, else the selected one (X-Branch-Id), else all your branches',
        filters: { branchId: 'Branch ID' },
        find: (request) =>
          this.employees(request, {
            active: true,
            branchId: this.branchFilter(request),
          }),
      },
      {
        kind: 'sellers',
        item: EmployeeLookupItemDto,
        description:
          'Employees of your branches, deactivated ones too unless activeOnly=true: report filters for past sales',
        filters: { activeOnly: 'true: active employees only' },
        find: (request) =>
          this.employees(request, {
            active: request.filters.activeOnly === 'true',
          }),
      },
      {
        kind: 'directors',
        description:
          'Directors (owners, investors) with an active account; branchId: those whose deposits and withdrawals are recorded there (Laravel category-directors)',
        filters: { branchId: 'Branch ID' },
        find: (request) => this.directors(request),
      },
    );
  }

  private branches(
    kind: string,
    description: string,
    type?: BranchType,
    filters: Record<string, string> = {},
    everyBranch = false,
  ): LookupKind {
    return {
      kind,
      description,
      filters,
      find: async ({ search, limit, ids, filters: given, scope }) => {
        const filterType = given.type;
        if (filterType && !BRANCH_TYPES.includes(filterType as BranchType)) {
          throw new BadRequestException(
            `type must be one of ${BRANCH_TYPES.join(', ')}.`,
          );
        }
        const rows = await this.prisma.branch.findMany({
          where: {
            isActive: true,
            type: type ?? (filterType as BranchType | undefined),
            ...(!everyBranch &&
              scope.accessible !== 'all' && {
                id: { in: [...scope.accessible] },
              }),
            ...(ids
              ? { id: { in: ids } }
              : search && {
                  OR: [{ name: contains(search) }, { code: contains(search) }],
                }),
          },
          select: { id: true, name: true, code: true, type: true, slug: true },
          orderBy: { code: 'asc' },
          take: limit,
        });
        return rows.map((row) => ({ ...row, label: row.name }));
      },
    };
  }

  /** The branch the request means: branchId, the selected one, or none. */
  private branchFilter({ filters, scope }: LookupRequest): string | undefined {
    const branchId = filters.branchId ?? scope.branchId ?? undefined;
    if (!branchId) return undefined;
    if (!isUUID(branchId)) {
      throw new BadRequestException('branchId must be a UUID.');
    }
    if (!scope.canAccess(branchId)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    return branchId;
  }

  private async employees(
    { search, limit, ids, scope }: LookupRequest,
    { active, branchId }: { active: boolean; branchId?: string },
  ): Promise<LookupItem[]> {
    const number = search ? parseEmployeeCode(search) : null;
    const where: Prisma.EmployeeWhereInput = {
      user: {
        deletedAt: null,
        ...(active && { isActive: true }),
        ...(branchId
          ? { branches: { some: { branchId } } }
          : scope.accessible !== 'all' && {
              branches: { some: { branchId: { in: [...scope.accessible] } } },
            }),
      },
      ...(ids
        ? { userId: { in: ids } }
        : search && {
            OR: [
              { user: { name: contains(search) } },
              ...(number ? [{ employeeNo: number }] : []),
            ],
          }),
    };
    const rows = await this.prisma.employee.findMany({
      where,
      select: {
        userId: true,
        employeeNo: true,
        photo: { select: fileLinkSelect },
        user: { select: { name: true, isActive: true } },
        designation: { select: { name: true } },
      },
      orderBy: { user: { name: 'asc' } },
      take: limit,
    });
    return Promise.all(
      rows.map(async (row) => ({
        id: row.userId,
        label: row.user.name,
        employeeCode: formatEmployeeCode(row.employeeNo),
        designation: row.designation.name,
        isActive: row.user.isActive,
        photoThumbUrl: row.photo
          ? await this.files.url(row.photo, { width: PHOTO_THUMB_SIZE })
          : null,
      })),
    );
  }

  private async directors({
    search,
    limit,
    ids,
    filters: { branchId },
  }: LookupRequest): Promise<LookupItem[]> {
    if (branchId && !isUUID(branchId)) {
      throw new BadRequestException('branchId must be a UUID.');
    }
    const rows = await this.prisma.user.findMany({
      where: {
        kind: UserKind.DIRECTOR,
        deletedAt: null,
        isActive: true,
        ...(branchId && { directorBranches: { some: { branchId } } }),
        ...(ids ? { id: { in: ids } } : search && { name: contains(search) }),
      },
      select: { id: true, name: true, title: true },
      orderBy: { name: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({ ...row, label: row.name }));
  }
}
