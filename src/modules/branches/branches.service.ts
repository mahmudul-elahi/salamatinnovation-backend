import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AuditAction, type Branch, type Prisma } from '@prisma/client';
import type { Cache } from 'cache-manager';
import { toOrderBy } from '../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import { RequestContext } from '../../common/context/request-context.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { UsersService } from '../users/users.service.js';
import {
  BRANCH_SORT_FIELDS,
  type BranchListQueryDto,
  type CreateBranchDto,
  type UpdateBranchDto,
} from './dto/branch.dto.js';
import {
  BRANCH_CREATED_EVENT,
  type BranchCreatedEvent,
} from './branches.events.js';

/** Cached ids of the active branches (tests that add branches directly clear it). */
export const ACTIVE_IDS_CACHE_KEY = 'branches:active-ids';
const ACTIVE_IDS_CACHE_TTL_MS = 60_000;

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    private readonly events: EventEmitter2,
  ) {}

  async list(query: BranchListQueryDto): Promise<PaginatedResult<Branch>> {
    const search = query.search?.trim();
    const where: Prisma.BranchWhereInput = {
      type: query.type,
      isActive: query.isActive,
      ...(search && {
        OR: [
          { name: { contains: search, mode: 'insensitive' } },
          { code: { contains: search, mode: 'insensitive' } },
          { slug: { contains: search.toLowerCase() } },
        ],
      }),
    };

    const [items, total] = await Promise.all([
      this.prisma.branch.findMany({
        where,
        // Without an explicit sortBy, list by code A-Z.
        orderBy: query.sortBy
          ? toOrderBy(query, BRANCH_SORT_FIELDS, 'code')
          : { code: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.branch.count({ where }),
    ]);
    return createPaginatedResult(items, total, query.page, query.limit);
  }

  async findById(id: string): Promise<Branch> {
    const branch = await this.prisma.branch.findUnique({ where: { id } });
    if (!branch) {
      throw new NotFoundException('Branch not found.');
    }
    return branch;
  }

  async create(dto: CreateBranchDto): Promise<Branch> {
    const branch = await this.prisma.$transaction(async (tx) => {
      const created = await tx.branch.create({
        data: {
          code: dto.code,
          type: dto.type,
          slug: dto.slug ?? dto.code.toLowerCase(),
          name: dto.name,
          address: dto.address,
          phone: dto.phone,
          email: dto.email,
          timezone: dto.timezone,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Branch,
          entityId: created.id,
          entityLabel: branchLabel(created),
          action: AuditAction.CREATED,
          after: branchSnapshot(created),
        },
        tx,
      );
      return created;
    });
    await this.cache.del(ACTIVE_IDS_CACHE_KEY);
    this.events.emit(BRANCH_CREATED_EVENT, {
      branchId: branch.id,
      code: branch.code,
      name: branch.name,
      createdById: RequestContext.current()?.actorId ?? null,
    } satisfies BranchCreatedEvent);
    return branch;
  }

  /**
   * Updates a branch. Its assigned users' cached profiles are dropped, so a
   * rename shows up and a deactivation cuts off access on their next request.
   */
  async update(id: string, dto: UpdateBranchDto): Promise<Branch> {
    const current = await this.findById(id);
    const branch = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.branch.update({ where: { id }, data: dto });
      await this.audit.record(
        {
          entityType: AuditEntity.Branch,
          entityId: id,
          entityLabel: branchLabel(updated),
          action: AuditAction.UPDATED,
          before: branchSnapshot(current),
          after: branchSnapshot(updated),
        },
        tx,
      );
      return updated;
    });

    const assignments = await this.prisma.userBranch.findMany({
      where: { branchId: id },
      select: { userId: true },
    });
    await this.users.invalidateAuthCache(...assignments.map((a) => a.userId));
    await this.cache.del(ACTIVE_IDS_CACHE_KEY);
    return branch;
  }

  /** Whether the branch exists and is active. Served from a short cache. */
  async isActive(id: string): Promise<boolean> {
    return (await this.activeIds()).includes(id);
  }

  private async activeIds(): Promise<string[]> {
    const cached = await this.cache.get<string[]>(ACTIVE_IDS_CACHE_KEY);
    if (cached) return cached;

    const branches = await this.prisma.branch.findMany({
      where: { isActive: true },
      select: { id: true },
    });
    const ids = branches.map((b) => b.id);
    await this.cache.set(ACTIVE_IDS_CACHE_KEY, ids, ACTIVE_IDS_CACHE_TTL_MS);
    return ids;
  }
}

const branchLabel = (branch: Branch) => `${branch.code} ${branch.name}`;

function branchSnapshot(branch: Branch): AuditSnapshot {
  return {
    code: branch.code,
    type: branch.type,
    slug: branch.slug,
    name: branch.name,
    address: branch.address,
    phone: branch.phone,
    email: branch.email,
    timezone: branch.timezone,
    status: branch.isActive ? 'Active' : 'Inactive',
  };
}
