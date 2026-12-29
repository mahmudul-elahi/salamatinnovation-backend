import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, BranchType, type PolicyText } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import {
  POLICY_KEY_PATTERN,
  type PolicyDto,
  type PolicyKeyDto,
  type UpsertPolicyDto,
} from './dto/policy.dto.js';
import { POLICY_KEYS } from './policy-keys.js';

interface Storefront {
  id: string;
  slug: string;
  name: string;
}

/** "" for the shared texts (PolicyText.branchId is never NULL). */
const SHARED = '';

/**
 * Policy texts (returns, warranty, privacy, terms…; Laravel's policy
 * widgets). A text is shared by every online store, or one store's own
 * version, which that store shows instead of the shared one.
 */
@Injectable()
export class PoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** The shared texts, or one store's own (not the shared ones it shows). */
  async list(storefrontId?: string): Promise<PolicyDto[]> {
    const storefront = await this.storefront(storefrontId);
    const rows = await this.prisma.policyText.findMany({
      where: { branchId: storefront?.id ?? SHARED },
      orderBy: { key: 'asc' },
    });
    return rows.map((row) => toDto(row, storefront));
  }

  /** The standard keys, then the others in use. */
  async keys(): Promise<PolicyKeyDto[]> {
    const rows = await this.prisma.policyText.findMany({
      select: { key: true, title: true, branchId: true },
      orderBy: [{ key: 'asc' }, { branchId: 'asc' }],
    });
    const shared = new Set(
      rows.filter((r) => r.branchId === SHARED).map((r) => r.key),
    );
    const standard = new Set<string>(POLICY_KEYS.map((p) => p.key));
    const others = new Map<string, string>();
    for (const row of rows) {
      if (!standard.has(row.key) && !others.has(row.key)) {
        others.set(row.key, row.title);
      }
    }
    return [
      ...POLICY_KEYS.map((p) => ({ ...p, isStandard: true })),
      ...[...others].map(([key, title]) => ({ key, title, isStandard: false })),
    ].map((p) => ({ ...p, hasText: shared.has(p.key) }));
  }

  async get(key: string, storefrontId?: string): Promise<PolicyDto> {
    const storefront = await this.storefront(storefrontId);
    const row = await this.prisma.policyText.findUnique({
      where: { branchId_key: { branchId: storefront?.id ?? SHARED, key } },
    });
    if (!row) throw new NotFoundException('Policy not found.');
    return toDto(row, storefront);
  }

  /** Creates the text, or replaces its title and body. */
  async upsert(
    key: string,
    dto: UpsertPolicyDto,
    actorId: string,
  ): Promise<PolicyDto> {
    if (!POLICY_KEY_PATTERN.test(key) || key.length > 100 || key === 'keys') {
      throw new BadRequestException(
        'The key must be lowercase words joined by hyphens, e.g. return-policy (at most 100 characters).',
      );
    }
    const storefront = await this.storefront(dto.storefrontId);
    const branchId = storefront?.id ?? SHARED;
    const row = await this.prisma.$transaction(async (tx) => {
      const before = await tx.policyText.findUnique({
        where: { branchId_key: { branchId, key } },
      });
      const title = dto.title ?? before?.title ?? titleFromKey(key);
      const saved = before
        ? await tx.policyText.update({
            where: { id: before.id },
            data: { title, body: dto.body, updatedBy: actorId },
          })
        : await tx.policyText.create({
            data: { branchId, key, title, body: dto.body, updatedBy: actorId },
          });
      await this.audit.record(
        {
          entityType: AuditEntity.PolicyText,
          entityId: saved.id,
          entityLabel: label(key, storefront),
          action: before ? AuditAction.UPDATED : AuditAction.CREATED,
          before: before ? snapshot(before) : null,
          after: snapshot(saved),
        },
        tx,
      );
      return saved;
    });
    return toDto(row, storefront);
  }

  async remove(key: string, storefrontId?: string): Promise<void> {
    const storefront = await this.storefront(storefrontId);
    const branchId = storefront?.id ?? SHARED;
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.policyText.findUnique({
        where: { branchId_key: { branchId, key } },
      });
      if (!row) throw new NotFoundException('Policy not found.');
      await tx.policyText.delete({ where: { id: row.id } });
      await this.audit.record(
        {
          entityType: AuditEntity.PolicyText,
          entityId: row.id,
          entityLabel: label(key, storefront),
          action: AuditAction.DELETED,
          before: snapshot(row),
        },
        tx,
      );
    });
  }

  /**
   * What an active online store shows: its own texts, and the shared ones
   * it has no own version of. Without a slug: the shared texts.
   */
  async published(slug?: string, key?: string): Promise<PolicyDto[]> {
    let storefront: Storefront | null = null;
    if (slug) {
      storefront = await this.prisma.branch.findFirst({
        where: { slug, type: BranchType.ONLINE, isActive: true },
        select: { id: true, slug: true, name: true },
      });
      if (!storefront) throw new NotFoundException('Storefront not found.');
    }
    const rows = await this.prisma.policyText.findMany({
      where: {
        branchId: { in: storefront ? [storefront.id, SHARED] : [SHARED] },
        ...(key && { key }),
      },
      orderBy: { key: 'asc' },
    });
    const byKey = new Map<string, PolicyDto>();
    for (const row of rows) {
      const own = row.branchId !== SHARED;
      if (own || !byKey.has(row.key)) {
        byKey.set(row.key, toDto(row, own ? storefront : null));
      }
    }
    return [...byKey.values()];
  }

  /** The online store an admin request names; 400 if it is not one. */
  private async storefront(id?: string): Promise<Storefront | null> {
    if (!id) return null;
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { id: true, slug: true, name: true, type: true },
    });
    if (!branch) throw new NotFoundException('Storefront not found.');
    if (branch.type !== BranchType.ONLINE) {
      throw new BadRequestException(
        'Policies belong to online stores; this branch is not one.',
      );
    }
    return { id: branch.id, slug: branch.slug, name: branch.name };
  }
}

/** "return-policy" → "Return Policy" (as Laravel named its widgets). */
export function titleFromKey(key: string): string {
  const standard = POLICY_KEYS.find((p) => p.key === key);
  if (standard) return standard.title;
  return key
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

const label = (key: string, storefront: Storefront | null) =>
  storefront ? `${storefront.slug}: ${key}` : key;

/** Long texts are cut in the audit log; the change itself still shows. */
const AUDIT_BODY_LIMIT = 2_000;

function snapshot(row: PolicyText): AuditSnapshot {
  const body =
    row.body.length > AUDIT_BODY_LIMIT
      ? `${row.body.slice(0, AUDIT_BODY_LIMIT)}… (${row.body.length} characters)`
      : row.body;
  return { title: row.title, body };
}

function toDto(row: PolicyText, storefront: Storefront | null): PolicyDto {
  return {
    id: row.id,
    key: row.key,
    title: row.title,
    body: row.body,
    storefront,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
