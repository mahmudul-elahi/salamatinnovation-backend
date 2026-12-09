import { Injectable } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { AuditAction, type Prisma } from '@prisma/client';
import type { Permission } from '../../common/constants/permissions.constants.js';
import { RequestContext } from '../../common/context/request-context.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  AUDIT_WEBHOOK_EVENTS,
  WEBHOOKS_CHANGED_EVENT,
} from '../integrations/webhook-events.js';
import type { AuditEntityType } from './audit.constants.js';
import type { AuditChangeDto, AuditLogDto } from './dto/audit-log.dto.js';

/** A value as a snapshot may hold it; stored as display text. */
export type AuditValue =
  string | number | boolean | Date | null | undefined | readonly string[];

/** A record's fields as people read them (names, not ids). */
export type AuditSnapshot = Record<string, AuditValue>;

export interface AuditEntry {
  entityType: AuditEntityType;
  /** Null when there is no record, e.g. a sign-in for an unknown email. */
  entityId: string | null;
  /** The record's name at the time, e.g. "EMP-0004 Farhana Akter". */
  entityLabel?: string | null;
  action: AuditAction;
  /** Fields before the action; leave out for CREATED. */
  before?: AuditSnapshot | null;
  /** Fields after the action; leave out for DELETED. */
  after?: AuditSnapshot | null;
  /** Fields only holders of a permission may see, e.g. salary. */
  sensitive?: Partial<Record<string, Permission>>;
  /**
   * Who acted. Defaults to the signed-in user of the current request (none
   * for jobs and the seed). Set it when acting for someone who is not signed
   * in, e.g. a user resetting their own password.
   */
  actorId?: string | null;
}

export interface AuditFilters {
  entityType?: string;
  entityId?: string;
  action?: AuditAction;
  actorId?: string;
  /** Matches the record label, the actor's name or email, or the IP. */
  search?: string;
  from?: Date;
  to?: Date;
}

/**
 * Emitted for every entry. Its transaction may still be open, or fail.
 */
export const AUDIT_RECORDED_EVENT = 'audit.recorded';
export interface AuditRecordedEvent {
  entityType: string;
  entityId: string | null;
}

/** Prisma client or transaction client: record inside the change's transaction. */
type AuditDb = {
  auditLog: Prisma.TransactionClient['auditLog'];
  webhookOutbox: Prisma.TransactionClient['webhookOutbox'];
};

/** How long the list of subscribed webhook events is trusted. */
const SUBSCRIBED_TTL_MS = 30_000;

/**
 * The audit log: who created, changed, deleted or restored what, when, and
 * from where. Services call `record()` for every change they make, inside
 * the same transaction, passing snapshots of display values; the entry
 * lists the fields that changed. Entries are never updated or deleted.
 */
@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventEmitter2,
  ) {}

  /** Events some active webhook endpoint wants ("*": all), cached briefly. */
  private subscribed: { events: Set<string>; until: number } | null = null;

  @OnEvent(WEBHOOKS_CHANGED_EVENT)
  forgetSubscriptions(): void {
    this.subscribed = null;
  }

  async record(entry: AuditEntry, db: AuditDb = this.prisma): Promise<void> {
    const changes = diffChanges(entry.before ?? {}, entry.after ?? {});
    // An update that changed nothing is not worth an entry.
    if (entry.action === AuditAction.UPDATED && changes.length === 0) return;

    const context = RequestContext.current();
    const base = {
      entityType: entry.entityType,
      entityId: entry.entityId,
      entityLabel: entry.entityLabel ?? null,
      action: entry.action,
      actorId:
        entry.actorId !== undefined
          ? entry.actorId
          : (context?.actorId ?? null),
      ipAddress: context?.ipAddress ?? null,
      userAgent: context?.userAgent ?? null,
    };

    // Sensitive fields go to entries of their own, so they can be hidden
    // from people without the permission while the rest stays visible.
    const byPermission = new Map<Permission | null, AuditChangeDto[]>();
    for (const change of changes) {
      const permission = entry.sensitive?.[change.field] ?? null;
      byPermission.set(permission, [
        ...(byPermission.get(permission) ?? []),
        change,
      ]);
    }
    if (entry.action !== AuditAction.UPDATED && !byPermission.has(null)) {
      byPermission.set(null, []);
    }

    await db.auditLog.createMany({
      data: [...byPermission].map(([requiredPermission, list]) => ({
        ...base,
        changes: list as unknown as Prisma.InputJsonValue,
        requiredPermission,
      })),
    });
    await this.queueWebhook(entry, db);
    const event: AuditRecordedEvent = {
      entityType: entry.entityType,
      entityId: entry.entityId,
    };
    this.events.emit(AUDIT_RECORDED_EVENT, event);
  }

  /** The audited change's webhook event, if it is one (step 31). */
  private async queueWebhook(entry: AuditEntry, db: AuditDb): Promise<void> {
    const name = AUDIT_WEBHOOK_EVENTS[entry.entityType]?.[entry.action];
    if (!name || !entry.entityId) return;
    await this.addWebhookEvent(
      name,
      { id: entry.entityId, label: entry.entityLabel ?? null },
      db,
    );
  }

  /**
   * Queues a webhook event, inside the change's transaction when `db` is one,
   * so a change that is rolled back sends nothing. Skipped when no active
   * endpoint wants it.
   */
  async addWebhookEvent(
    event: string,
    data: Prisma.InputJsonObject,
    db: Pick<AuditDb, 'webhookOutbox'> = this.prisma,
  ): Promise<void> {
    const wanted = await this.subscribedEvents();
    if (!wanted.has('*') && !wanted.has(event)) return;
    await db.webhookOutbox.create({ data: { event, data } });
  }

  private async subscribedEvents(): Promise<Set<string>> {
    if (this.subscribed && this.subscribed.until > Date.now()) {
      return this.subscribed.events;
    }
    const rows = await this.prisma.webhookEndpoint.findMany({
      where: { status: 'ACTIVE' },
      select: { events: true },
    });
    const events = new Set(rows.flatMap((r) => r.events));
    this.subscribed = { events, until: Date.now() + SUBSCRIBED_TTL_MS };
    return events;
  }

  /**
   * Entries the viewer may see, newest first. Entries holding sensitive
   * values need their permission.
   */
  async list(
    viewer: AuthenticatedUser,
    filters: AuditFilters,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<AuditLogDto>> {
    const search = filters.search?.trim();
    const where: Prisma.AuditLogWhereInput = {
      entityType: filters.entityType,
      entityId: filters.entityId,
      action: filters.action,
      actorId: filters.actorId,
      createdAt:
        filters.from || filters.to
          ? { gte: filters.from, lte: filters.to }
          : undefined,
      AND: [
        viewer.isSuperAdmin
          ? {}
          : {
              OR: [
                { requiredPermission: null },
                { requiredPermission: { in: viewer.permissions } },
              ],
            },
        search
          ? {
              OR: [
                { entityLabel: { contains: search, mode: 'insensitive' } },
                { ipAddress: { contains: search } },
                {
                  actor: {
                    OR: [
                      { name: { contains: search, mode: 'insensitive' } },
                      { email: { contains: search, mode: 'insensitive' } },
                    ],
                  },
                },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.auditLog.findMany({
        where,
        include: { actor: { select: { id: true, name: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => ({
        id: row.id,
        entityType: row.entityType,
        entityId: row.entityId,
        entityLabel: row.entityLabel,
        action: row.action,
        changes: row.changes as unknown as AuditChangeDto[],
        actor: row.actor,
        ipAddress: row.ipAddress,
        userAgent: row.userAgent,
        createdAt: row.createdAt,
      })),
      total,
      page,
      limit,
    );
  }
}

/** Display text for a snapshot value. */
export function displayValue(value: AuditValue): string | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    return value.length > 0 ? [...value].map(String).sort().join(', ') : null;
  }
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

/** The fields whose display value differs, in snapshot order. */
export function diffChanges(
  before: AuditSnapshot,
  after: AuditSnapshot,
): AuditChangeDto[] {
  const fields = [...new Set([...Object.keys(after), ...Object.keys(before)])];
  return fields
    .map((field) => ({
      field,
      oldValue: displayValue(before[field]),
      newValue: displayValue(after[field]),
    }))
    .filter((change) => change.oldValue !== change.newValue);
}
