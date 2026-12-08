import type { Type } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { AuditEntityType } from '../audit/audit.constants.js';
import type { ImageSlots } from '../catalog/catalog-images.js';

/** A saved record with its relations, whatever its kind. */
export type ContentRow = Record<string, unknown> & { id: string };
export type Where = Record<string, unknown>;

/** The content tables, by their Prisma name. */
export type ContentModel =
  | 'page'
  | 'slider'
  | 'popup'
  | 'reel'
  | 'faqCategory'
  | 'faq'
  | 'newsPost'
  | 'blogCategory'
  | 'blogTag'
  | 'blogPost'
  | 'teamMember'
  | 'outlet'
  | 'career'
  | 'happyCustomer'
  | 'pressArticle'
  | 'vlog';

/**
 * One kind of website content. The lists all work alike: staff list, add,
 * change and delete records and their images. A definition says what is
 * particular; ContentService and contentController() do the rest.
 */
export interface ContentDef {
  model: ContentModel;
  entity: AuditEntityType;
  /** In messages: "Outlet". */
  noun: string;
  /** Under /api. */
  path: string;
  tag: string;
  /** "outlets": needs outlets:read, :write and :delete. */
  permission: string;
  create: Type<object>;
  update: Type<object>;
  dto: Type<object>;
  query?: Type<PaginationDto>;
  /** The column that names a record. */
  label: string;
  /** Text columns `search` looks in. */
  search: string[];
  filter?: (query: PaginationDto) => Where;
  orderBy: object[];
  include?: object;
  images?: ImageSlots<string>;
  /** Has a slug, made from the label when left out. */
  slug?: 'unique' | 'per-store';
  /** DATE columns, "2026-12-08" in the API. */
  days?: string[];
  /** Changes the columns before they are saved. */
  prepare?: (
    data: Record<string, unknown>,
    context: {
      tx: Prisma.TransactionClient;
      current: ContentRow | null;
      actorId: string;
    },
  ) => Promise<void> | void;
  after?: (tx: Prisma.TransactionClient, row: ContentRow) => Promise<void>;
  /** Fields the API shows beyond the columns. */
  extra?: (
    row: ContentRow,
    url: (fileId: string | null) => string | null,
  ) => object;
}
