import { createHash } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  AuditAction,
  BranchType,
  SeoEntityType,
  type SeoMeta,
} from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { CatalogEvent } from '../../catalog/catalog.events.js';
import type {
  SeoFieldsDto,
  SeoRowDto,
  SeoViewDto,
  UpdateSeoDto,
} from '../dto/seo.dto.js';

/** The shared row's storefrontId. */
const SHARED = '';

interface Entity {
  name: string;
  slug: string;
}

/**
 * Meta tags and long descriptions of products, categories and brands
 * (Laravel seo and long_descriptions). The shared row is what every online
 * store shows; a store's own row overrides it field by field.
 */
@Injectable()
export class SeoService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly events: EventEmitter2,
  ) {}

  async get(
    entityType: SeoEntityType,
    entityId: string,
    storefrontId: string | undefined,
  ): Promise<SeoViewDto> {
    const entity = await this.entity(entityType, entityId);
    if (storefrontId) await this.storefront(storefrontId);
    return this.view(entityType, entityId, entity, storefrontId ?? null);
  }

  /**
   * Saves the shared values or one store's. Fields left out keep their
   * value; a row left with nothing in it is deleted, so the store falls
   * back on the shared values again.
   */
  async update(
    actor: AuthenticatedUser,
    entityType: SeoEntityType,
    entityId: string,
    dto: UpdateSeoDto,
  ): Promise<SeoViewDto> {
    const entity = await this.entity(entityType, entityId);
    const storefront = dto.storefrontId
      ? await this.storefront(dto.storefrontId)
      : null;
    const key = storefront?.id ?? SHARED;
    await this.prisma.$transaction(async (tx) => {
      const where = {
        storefrontId_entityType_entityId: {
          storefrontId: key,
          entityType,
          entityId,
        },
      };
      const current = await tx.seoMeta.findUnique({ where });
      const next = {
        metaTitle:
          dto.metaTitle !== undefined
            ? dto.metaTitle
            : (current?.metaTitle ?? null),
        metaDescription:
          dto.metaDescription !== undefined
            ? dto.metaDescription
            : (current?.metaDescription ?? null),
        tags: dto.tags ?? current?.tags ?? [],
        longDescription:
          dto.longDescription !== undefined
            ? dto.longDescription
            : (current?.longDescription ?? null),
      };
      const empty =
        !next.metaTitle &&
        !next.metaDescription &&
        next.tags.length === 0 &&
        !next.longDescription;
      if (empty) {
        if (current) await tx.seoMeta.delete({ where });
      } else {
        await tx.seoMeta.upsert({
          where,
          create: {
            storefrontId: key,
            entityType,
            entityId,
            ...next,
            updatedById: actor.id,
          },
          update: { ...next, updatedById: actor.id },
        });
      }
      await this.audit.record(
        {
          entityType: AuditEntity.SeoMeta,
          entityId,
          entityLabel: label(entityType, entity, storefront?.slug),
          action: current
            ? empty
              ? AuditAction.DELETED
              : AuditAction.UPDATED
            : AuditAction.CREATED,
          before: current ? snapshot(current) : null,
          after: empty ? null : snapshot(next),
        },
        tx,
      );
    });
    this.emitChanged(entityType, entityId);
    return this.view(entityType, entityId, entity, storefront?.id ?? null);
  }

  /** Deletes the shared values or one store's (it then shows the shared). */
  async remove(
    entityType: SeoEntityType,
    entityId: string,
    storefrontId: string | undefined,
  ): Promise<void> {
    const entity = await this.entity(entityType, entityId);
    const storefront = storefrontId
      ? await this.storefront(storefrontId)
      : null;
    const where = {
      storefrontId_entityType_entityId: {
        storefrontId: storefront?.id ?? SHARED,
        entityType,
        entityId,
      },
    };
    await this.prisma.$transaction(async (tx) => {
      const current = await tx.seoMeta.findUnique({ where });
      if (!current) {
        throw new NotFoundException('There are no such SEO values to delete.');
      }
      await tx.seoMeta.delete({ where });
      await this.audit.record(
        {
          entityType: AuditEntity.SeoMeta,
          entityId,
          entityLabel: label(entityType, entity, storefront?.slug),
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
    this.emitChanged(entityType, entityId);
  }

  private async view(
    entityType: SeoEntityType,
    entityId: string,
    entity: Entity,
    storefrontId: string | null,
  ): Promise<SeoViewDto> {
    const rows = await this.prisma.seoMeta.findMany({
      where: {
        entityType,
        entityId,
        storefrontId: { in: storefrontId ? [SHARED, storefrontId] : [SHARED] },
      },
    });
    const shared = rows.find((r) => r.storefrontId === SHARED) ?? null;
    const own = storefrontId
      ? (rows.find((r) => r.storefrontId === storefrontId) ?? null)
      : null;
    return {
      entityType,
      entityId,
      name: entity.name,
      slug: entity.slug,
      storefrontId,
      shared: shared && toRow(shared),
      storefront: own && toRow(own),
      effective: effective(shared, own),
    };
  }

  private async entity(type: SeoEntityType, id: string): Promise<Entity> {
    const select = { name: true, slug: true } as const;
    let found: Entity | null;
    switch (type) {
      case SeoEntityType.PRODUCT:
      case SeoEntityType.PRE_OWNED:
        found = await this.prisma.product.findFirst({
          where: { id, deletedAt: null },
          select,
        });
        break;
      case SeoEntityType.CATEGORY:
        found = await this.prisma.category.findUnique({
          where: { id },
          select,
        });
        break;
      case SeoEntityType.BRAND:
        found = await this.prisma.brand.findUnique({ where: { id }, select });
        break;
    }
    if (!found) {
      throw new NotFoundException(`${type.toLowerCase()} not found.`);
    }
    return found;
  }

  private async storefront(id: string): Promise<{ id: string; slug: string }> {
    const branch = await this.prisma.branch.findUnique({
      where: { id },
      select: { id: true, slug: true, type: true },
    });
    if (!branch || branch.type !== BranchType.ONLINE) {
      throw new BadRequestException(
        'storefrontId must be an online store (a branch of type ONLINE).',
      );
    }
    return branch;
  }

  private emitChanged(type: SeoEntityType, id: string): void {
    if (type === SeoEntityType.PRODUCT || type === SeoEntityType.PRE_OWNED) {
      this.events.emit(CatalogEvent.ProductChanged, { productId: id });
    } else if (type === SeoEntityType.CATEGORY) {
      this.events.emit(CatalogEvent.CategoryChanged, { categoryId: id });
    } else {
      this.events.emit(CatalogEvent.BrandChanged, { brandId: id });
    }
  }
}

function effective(shared: SeoMeta | null, own: SeoMeta | null): SeoFieldsDto {
  return {
    metaTitle: own?.metaTitle ?? shared?.metaTitle ?? null,
    metaDescription: own?.metaDescription ?? shared?.metaDescription ?? null,
    tags: own?.tags.length ? own.tags : (shared?.tags ?? []),
    longDescription: own?.longDescription ?? shared?.longDescription ?? null,
  };
}

function toRow(row: SeoMeta): SeoRowDto {
  return {
    id: row.id,
    storefrontId: row.storefrontId || null,
    metaTitle: row.metaTitle,
    metaDescription: row.metaDescription,
    tags: row.tags,
    longDescription: row.longDescription,
    updatedAt: row.updatedAt,
  };
}

function label(
  type: SeoEntityType,
  entity: Entity,
  storefront?: string,
): string {
  const text = `${type} ${entity.name}`;
  return storefront ? `${storefront}: ${text}` : text;
}

function snapshot(fields: SeoFieldsDto): AuditSnapshot {
  return {
    metaTitle: fields.metaTitle,
    metaDescription: fields.metaDescription,
    tags: fields.tags,
    // The text itself can be long: its size and a fingerprint show a change.
    longDescription: fields.longDescription
      ? `${fields.longDescription.length} characters (${createHash('sha256').update(fields.longDescription).digest('hex').slice(0, 8)})`
      : null,
  };
}
