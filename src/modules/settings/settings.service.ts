import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditAction, Prisma, SettingScope } from '@prisma/client';
import type { z } from 'zod';
import { PrismaService } from '../../database/prisma.service.js';
import { SecretBox } from '../../infrastructure/crypto/secret-box.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type { SettingsGroup } from './definitions/settings-group.js';

/** How long a process keeps a group in memory before reading it again. */
const CACHE_TTL_MS = 30_000;

/** What a secret looks like in responses once it is set. */
export const SECRET_MASK = '••••';

const COMPANY = { scope: SettingScope.COMPANY, branchId: '' } as const;

/**
 * Company settings, as typed groups (see `definitions/`). A key without a
 * row has its default, so a fresh database works and new keys need no
 * migration. Reads are cached per process for 30 seconds (security checks
 * run on every request), and a change clears this process's cache at once;
 * other instances pick it up within 30 seconds.
 */
@Injectable()
export class SettingsService {
  private readonly cache = new Map<string, { value: unknown; until: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretBox,
    private readonly audit: AuditService,
  ) {}

  /** Every key of the group, with its value or default (secrets opened). */
  async get<S extends z.ZodObject>(
    group: SettingsGroup<S>,
  ): Promise<z.infer<S>> {
    const hit = this.cache.get(group.name);
    if (hit && hit.until > Date.now()) return hit.value as z.infer<S>;

    const rows = await this.prisma.setting.findMany({
      where: { ...COMPANY, group: group.name },
    });
    const stored: Record<string, unknown> = {};
    for (const row of rows) {
      stored[row.key] = row.isSecret
        ? this.secrets.open(row.value as string)
        : row.value;
    }
    // Unknown or now-invalid stored keys fall back to their defaults.
    const parsed = group.schema.safeParse(stored);
    const value = (
      parsed.success ? parsed.data : group.schema.parse({})
    ) as z.infer<S>;
    this.cache.set(group.name, { value, until: Date.now() + CACHE_TTL_MS });
    return value;
  }

  /** The group as the API shows it: secrets that are set read as "••••". */
  async view<S extends z.ZodObject>(
    group: SettingsGroup<S>,
  ): Promise<z.infer<S>> {
    const values = { ...(await this.get(group)) } as Record<string, unknown>;
    for (const key of group.secretKeys ?? []) {
      if (values[key]) values[key] = SECRET_MASK;
    }
    return values as z.infer<S>;
  }

  /**
   * Changes the keys sent (others stay), checks them with the group's
   * schema, and records the change in the audit log. A secret sent as "••••"
   * is left as it is.
   */
  async update<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    patch: Record<string, unknown>,
    actorId: string,
  ): Promise<z.infer<S>> {
    const secretKeys = new Set<string>(group.secretKeys ?? []);
    const changes = Object.fromEntries(
      Object.entries(patch).filter(
        ([key, value]) =>
          value !== undefined &&
          !(secretKeys.has(key) && value === SECRET_MASK),
      ),
    );
    const parsed = group.schema.partial().strict().safeParse(changes);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map(
          (issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`,
        ),
      );
    }

    const before = await this.view(group);
    await this.prisma.$transaction(async (tx) => {
      for (const [key, value] of Object.entries(parsed.data)) {
        const isSecret = secretKeys.has(key);
        const stored =
          isSecret && typeof value === 'string' && value !== ''
            ? this.secrets.seal(value)
            : value;
        await tx.setting.upsert({
          where: {
            scope_branchId_group_key: { ...COMPANY, group: group.name, key },
          },
          create: {
            ...COMPANY,
            group: group.name,
            key,
            value: stored as Prisma.InputJsonValue,
            isSecret,
            updatedBy: actorId,
          },
          update: {
            value: stored as Prisma.InputJsonValue,
            isSecret,
            updatedBy: actorId,
          },
        });
      }
      this.cache.delete(group.name);
      const after = await this.viewWith(tx, group);
      await this.audit.record(
        {
          entityType: AuditEntity.Setting,
          entityId: null,
          entityLabel: group.name,
          action: AuditAction.UPDATED,
          before: displayValues(before),
          after: displayValues(after),
        },
        tx,
      );
    });
    this.cache.delete(group.name);
    return this.view(group);
  }

  /** `view()` read inside a transaction, before it commits. */
  private async viewWith(
    tx: Prisma.TransactionClient,
    group: SettingsGroup,
  ): Promise<Record<string, unknown>> {
    const rows = await tx.setting.findMany({
      where: { ...COMPANY, group: group.name },
    });
    const values = group.schema.parse({}) as Record<string, unknown>;
    for (const row of rows) {
      values[row.key] = row.isSecret ? SECRET_MASK : row.value;
    }
    return values;
  }
}

/** Audit snapshots hold text: null stays null, the rest is stringified. */
function displayValues(values: object): Record<string, string | null> {
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      value === null || value === undefined
        ? null
        : typeof value === 'string'
          ? value
          : JSON.stringify(value),
    ]),
  );
}
