import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Permission } from '../../common/constants/permissions.constants.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';

export const DOCUMENT_FORMATS = ['pdf', 'xlsx', 'csv'] as const;
export type DocumentFormatName = (typeof DOCUMENT_FORMATS)[number];

export const MIME_TYPES: Record<DocumentFormatName, string> = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
};

/** A request, as the API received it. */
export interface DocumentRequest<P> {
  params: P;
  format: DocumentFormatName;
  user: AuthenticatedUser;
  scope: BranchScope;
}

/** What `generate` gets, in the worker (no request, no signed-in user). */
export interface DocumentContext<J> {
  /** What `prepare` returned. */
  params: J;
  format: DocumentFormatName;
  requestedById: string;
  /** Reports progress, 0-100 (cheap to call often). */
  progress: (percent: number) => Promise<void>;
}

export interface GeneratedDocument {
  buffer: Buffer;
  /** Download name without extension, e.g. "employees-2026-12-03". */
  fileName: string;
}

/**
 * Something the app can make as a file: a report, an export, bulk
 * payslips. The module that owns the data defines it and registers it with
 * `DocumentKindRegistry` in `onModuleInit`; `POST /documents` queues it.
 *
 * Access is decided once, in `prepare`, while the request is there: it
 * checks the parameters and returns everything `generate` needs, the
 * requester's branches and rights included, so the worker never has to
 * guess who asked.
 */
export interface DocumentKind<P = any, J = any> {
  /** e.g. "employees.list", "report.stock", "payslips.bulk". */
  kind: string;
  description: string;
  formats: readonly DocumentFormatName[];
  /** Needed to request it. */
  permission: Permission;
  /** The parameters the client sends. */
  params: z.ZodType<P>;
  prepare(request: DocumentRequest<P>): J | Promise<J>;
  generate(context: DocumentContext<J>): Promise<GeneratedDocument>;
}

/** Every document kind; modules add theirs on start-up. */
@Injectable()
export class DocumentKindRegistry {
  private readonly kinds = new Map<string, DocumentKind>();

  register(...kinds: DocumentKind[]): void {
    for (const kind of kinds) {
      if (this.kinds.has(kind.kind)) {
        throw new Error(`Document kind "${kind.kind}" is registered twice`);
      }
      this.kinds.set(kind.kind, kind);
    }
  }

  get(kind: string): DocumentKind | undefined {
    return this.kinds.get(kind);
  }

  all(): DocumentKind[] {
    return [...this.kinds.values()].sort((a, b) =>
      a.kind.localeCompare(b.kind),
    );
  }
}
