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

/** Company-wide settings, or one branch's. */
export interface SettingsTarget {
  /** A branch id for branch settings; omitted for company settings. */
  branchId?: string;
  /** Name in the audit log, e.g. "branch GUL-01"; defaults to the group. */
  label?: string;
}

const where = (branchId: string | undefined) =>
  branchId
    ? { scope: SettingScope.BRANCH, branchId }
    : { scope: SettingScope.COMPANY, branchId: '' };

/**
 * Settings, as typed groups (see `definitions/`), company-wide or per
 * branch. A key without a row has its default, so a fresh database works
 * and new keys need no migration; a stored value that no longer fits its
 * schema falls back to the default for that key alone. Reads are cached per
 * process for 30 seconds (security checks run on every request), and a
 * change clears this process's cache at once; other instances pick it up
 * within 30 seconds.
 */
@Injectable()
export class SettingsService {
  private readonly cache = new Map<string, { value: unknown; until: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretBox,
    private readonly audit: AuditService,
  ) {}

  /**
   * Every key of the group, with its value or default (secrets opened).
   * Inside a transaction, pass its client as `db`: reading through the pool
   * as well would hold two connections at once, and enough such
   * transactions running together would leave none free.
   */
  async get<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    target: SettingsTarget = {},
    db: Pick<Prisma.TransactionClient, 'setting'> = this.prisma,
  ): Promise<z.infer<S>> {
    const cacheKey = `${group.name}:${target.branchId ?? ''}`;
    const hit = this.cache.get(cacheKey);
    if (hit && hit.until > Date.now()) return hit.value as z.infer<S>;

    const rows = await db.setting.findMany({
      where: { ...where(target.branchId), group: group.name },
    });
    const value = this.assemble(group, rows, (row) =>
      row.isSecret ? this.secrets.open(row.value as string) : row.value,
    );
    this.cache.set(cacheKey, { value, until: Date.now() + CACHE_TTL_MS });
    return value;
  }

  /** The group as the API shows it: secrets that are set read as "••••". */
  async view<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    target: SettingsTarget = {},
  ): Promise<z.infer<S>> {
    return mask(group, await this.get(group, target));
  }

  /**
   * Changes the keys sent (others stay), checks them with the group's
   * schema, and records the change in the audit log. A secret sent as "••••"
   * is left as it is. Image keys may only be cleared (null) here; uploads
   * set them through `setImage`.
   */
  async update<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    patch: Record<string, unknown>,
    actorId: string,
    target: SettingsTarget = {},
  ): Promise<z.infer<S>> {
    const secretKeys = new Set<string>(group.secretKeys ?? []);
    const changes = Object.fromEntries(
      Object.entries(patch).filter(
        ([key, value]) =>
          value !== undefined &&
          !(secretKeys.has(key) && value === SECRET_MASK),
      ),
    );
    const misplacedImage = Object.entries(changes).find(
      ([key, value]) => group.images?.[key] && value !== null,
    );
    if (misplacedImage) {
      throw new BadRequestException(
        `${misplacedImage[0]}: upload the image on its own route; here it can only be removed (null)`,
      );
    }
    await this.write(group, changes, actorId, target);
    return this.view(group, target);
  }

  /**
   * Stores an uploaded image's key in its slot and returns the key it
   * replaced (to delete that file), or null.
   */
  async setImage<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    key: string,
    storageKey: string | null,
    actorId: string,
    target: SettingsTarget = {},
  ): Promise<string | null> {
    if (!group.images?.[key]) {
      throw new BadRequestException(`${group.name} has no image "${key}"`);
    }
    const previous = (await this.get(group, target)) as Record<string, unknown>;
    await this.write(group, { [key]: storageKey }, actorId, target);
    return (previous[key] as string | null) ?? null;
  }

  private async write<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    changes: Record<string, unknown>,
    actorId: string,
    target: SettingsTarget,
  ): Promise<void> {
    const secretKeys = new Set<string>(group.secretKeys ?? []);
    const parsed = group.schema.partial().strict().safeParse(changes);
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map(
          (issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`,
        ),
      );
    }
    // Zod fills in the defaults of keys that were not sent; only the keys
    // sent are written, so the others keep their stored values.
    const sent = Object.entries(parsed.data as Record<string, unknown>).filter(
      ([key]) => key in changes,
    );
    if (sent.length === 0) return;

    const scope = where(target.branchId);
    const before = await this.view(group, target);
    await this.prisma.$transaction(async (tx) => {
      for (const [key, value] of sent) {
        const isSecret = secretKeys.has(key);
        const stored =
          isSecret && typeof value === 'string' && value !== ''
            ? this.secrets.seal(value)
            : value;
        const json = (stored ?? Prisma.JsonNull) as Prisma.InputJsonValue;
        await tx.setting.upsert({
          where: {
            scope_branchId_group_key: { ...scope, group: group.name, key },
          },
          create: {
            ...scope,
            group: group.name,
            key,
            value: json,
            isSecret,
            updatedBy: actorId,
          },
          update: { value: json, isSecret, updatedBy: actorId },
        });
      }
      const rows = await tx.setting.findMany({
        where: { ...scope, group: group.name },
      });
      const after = mask(
        group,
        this.assemble(group, rows, (row) =>
          row.isSecret ? SECRET_MASK : row.value,
        ),
      );
      await this.audit.record(
        {
          entityType: AuditEntity.Setting,
          entityId: target.branchId ?? null,
          entityLabel: target.label ?? group.name,
          action: AuditAction.UPDATED,
          before: displayValues(before),
          after: displayValues(after),
        },
        tx,
      );
    });
    this.cache.delete(`${group.name}:${target.branchId ?? ''}`);
  }

  /**
   * Defaults, with each stored value that still fits its schema on top; a
   * value that doesn't (an old format) keeps the default for that key.
   */
  private assemble<S extends z.ZodObject>(
    group: SettingsGroup<S>,
    rows: { key: string; isSecret: boolean; value: unknown }[],
    read: (row: { key: string; isSecret: boolean; value: unknown }) => unknown,
  ): z.infer<S> {
    const values = group.schema.parse({}) as Record<string, unknown>;
    const shape = group.schema.shape as Record<string, z.ZodType>;
    for (const row of rows) {
      const field = shape[row.key];
      if (!field) continue;
      const parsed = field.safeParse(read(row));
      if (parsed.success) values[row.key] = parsed.data;
    }
    return values as z.infer<S>;
  }
}

function mask<S extends z.ZodObject>(
  group: SettingsGroup<S>,
  values: z.infer<S>,
): z.infer<S> {
  const masked = { ...values } as Record<string, unknown>;
  for (const key of group.secretKeys ?? []) {
    if (masked[key]) masked[key] = SECRET_MASK;
  }
  return masked as z.infer<S>;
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
