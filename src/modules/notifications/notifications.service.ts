import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Notification, Prisma } from '@prisma/client';
import type { Permission } from '../../common/constants/permissions.constants.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { Env } from '../../config/env.schema.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import { RealtimeEvent } from '../../infrastructure/realtime/realtime.constants.js';
import { RealtimeService } from '../../infrastructure/realtime/realtime.service.js';
import { EmailTemplatesService } from '../email-templates/email-templates.service.js';
import type {
  NotificationDto,
  NotificationQueryDto,
} from './dto/notification.dto.js';
import { NOTIFICATION_EMAIL } from './notification-email.js';

/** What a module says when it notifies someone. */
export interface NotificationInput {
  /** What happened, `<module>.<event>`: "documents.ready", "leave.approved". */
  type: string;
  title: string;
  body?: string | null;
  /** Frontend path to open, e.g. "/admin/hrm/leave/123". */
  link?: string | null;
  /** Ids and values the frontend needs; never shown as they are. */
  data?: Record<string, unknown> | null;
  /** Also email it (template `notifications.notice`). */
  email?: boolean;
}

export interface AudienceOptions {
  /** Only people who work in this branch (or in every branch). */
  branchId?: string;
  /** Leave this person out, usually whoever did it. */
  exceptUserId?: string;
}

/** Notifications older than this are deleted by the nightly cleanup. */
export const NOTIFICATION_RETENTION_DAYS = 90;

const DAY_MS = 24 * 60 * 60_000;

/**
 * In-app notifications (the bell). `notify()` stores one per person,
 * pushes it to their open tabs, and emails it if asked. Reading and
 * clearing them is for their owner only.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeService,
    private readonly mail: MailService,
    private readonly templates: EmailTemplatesService,
    config: ConfigService<Env, true>,
  ) {
    this.appUrl = config.get('APP_URL', { infer: true });
  }

  /**
   * Notifies these people; inactive and deleted accounts are skipped.
   * Returns how many were notified.
   */
  async notify(userIds: string[], input: NotificationInput): Promise<number> {
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: [...new Set(userIds)] },
        isActive: true,
        deletedAt: null,
      },
      select: { id: true, name: true, email: true },
    });
    if (users.length === 0) return 0;

    const rows = await this.prisma.notification.createManyAndReturn({
      data: users.map((user) => ({
        userId: user.id,
        type: input.type,
        title: input.title.slice(0, 200),
        body: input.body?.slice(0, 1000) ?? null,
        link: input.link ?? null,
        data: (input.data ?? undefined) as Prisma.InputJsonValue | undefined,
      })),
    });
    for (const row of rows) {
      this.realtime.toUsers(
        [row.userId],
        RealtimeEvent.NotificationNew,
        toDto(row),
      );
    }

    if (input.email) {
      for (const user of users) {
        // One failing address must not stop the others.
        await this.email(user, input).catch((error: unknown) =>
          this.logger.warn(
            `[NOTIFICATIONS] Email to ${user.id} not queued: ${(error as Error).message}`,
          ),
        );
      }
    }
    return users.length;
  }

  /**
   * Notifies everyone holding a permission (the super admin included),
   * e.g. the people who approve leave.
   */
  async notifyPermission(
    permission: Permission,
    input: NotificationInput,
    options: AudienceOptions = {},
  ): Promise<number> {
    const holders = await this.prisma.user.findMany({
      where: {
        isActive: true,
        deletedAt: null,
        ...(options.exceptUserId && { id: { not: options.exceptUserId } }),
        AND: [
          {
            OR: [
              { isSuperAdmin: true },
              {
                role: {
                  permissions: { some: { permission: { name: permission } } },
                },
              },
            ],
          },
          ...(options.branchId
            ? [
                {
                  OR: [
                    { isSuperAdmin: true },
                    {
                      role: {
                        permissions: {
                          some: {
                            permission: { name: 'branches:access_all' },
                          },
                        },
                      },
                    },
                    { branches: { some: { branchId: options.branchId } } },
                  ],
                },
              ]
            : []),
        ],
      },
      select: { id: true },
    });
    return this.notify(
      holders.map((u) => u.id),
      input,
    );
  }

  async list(
    userId: string,
    query: NotificationQueryDto,
  ): Promise<PaginatedResult<NotificationDto> & { unreadCount: number }> {
    const search = query.search?.trim();
    const where: Prisma.NotificationWhereInput = {
      userId,
      ...(query.status === 'read' && { readAt: { not: null } }),
      ...(query.status === 'unread' && { readAt: null }),
      ...((query.from || query.to) && {
        createdAt: {
          ...(query.from && { gte: query.from }),
          ...(query.to && { lt: new Date(query.to.getTime() + DAY_MS) }),
        },
      }),
      ...(search && {
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { body: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };
    const [rows, total, unreadCount] = await Promise.all([
      this.prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.notification.count({ where }),
      this.unreadCount(userId),
    ]);
    return {
      ...createPaginatedResult(rows.map(toDto), total, query.page, query.limit),
      unreadCount,
    };
  }

  unreadCount(userId: string): Promise<number> {
    return this.prisma.notification.count({ where: { userId, readAt: null } });
  }

  /** Marks one of your notifications read (again is fine); 404 if not yours. */
  async markRead(userId: string, id: string): Promise<NotificationDto> {
    const row = await this.own(userId, id);
    const updated = row.readAt
      ? row
      : await this.prisma.notification.update({
          where: { id },
          data: { readAt: new Date() },
        });
    await this.announceRead(userId, { ids: [id] });
    return toDto(updated);
  }

  async markAllRead(userId: string): Promise<{ updated: number }> {
    const { count } = await this.prisma.notification.updateMany({
      where: { userId, readAt: null },
      data: { readAt: new Date() },
    });
    await this.announceRead(userId, { all: true });
    return { updated: count };
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.own(userId, id);
    await this.prisma.notification.delete({ where: { id } });
    await this.announceRead(userId, { ids: [id], removed: true });
  }

  /** Deletes notifications older than the retention period. */
  async cleanUp(): Promise<number> {
    const { count } = await this.prisma.notification.deleteMany({
      where: {
        createdAt: {
          lt: new Date(Date.now() - NOTIFICATION_RETENTION_DAYS * DAY_MS),
        },
      },
    });
    return count;
  }

  private async own(userId: string, id: string): Promise<Notification> {
    const row = await this.prisma.notification.findFirst({
      where: { id, userId },
    });
    if (!row) throw new NotFoundException('Notification not found.');
    return row;
  }

  /** Other tabs update their bell. */
  private async announceRead(
    userId: string,
    change: { ids?: string[]; all?: boolean; removed?: boolean },
  ): Promise<void> {
    this.realtime.toUsers([userId], RealtimeEvent.NotificationsRead, {
      ...change,
      unreadCount: await this.unreadCount(userId),
    });
  }

  private async email(
    user: { name: string; email: string },
    input: NotificationInput,
  ): Promise<void> {
    await this.mail.send(
      user.email,
      await this.templates.render(NOTIFICATION_EMAIL, {
        name: user.name,
        title: input.title,
        body: input.body ?? '',
        link_url: `${this.appUrl}${input.link ?? ''}`,
      }),
    );
  }
}

export function toDto(row: Notification): NotificationDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    link: row.link,
    data: (row.data as Record<string, unknown> | null) ?? null,
    readAt: row.readAt,
    createdAt: row.createdAt,
  };
}
