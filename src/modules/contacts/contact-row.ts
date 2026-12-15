import {
  type ContactOrigin,
  ContactDocumentKind,
  Prisma,
} from '@prisma/client';
import { fileLinkSelect } from '../files/files.service.js';

export const contactInclude = {
  country: true,
  district: true,
  area: true,
  photo: { select: fileLinkSelect },
  logo: { select: fileLinkSelect },
  branches: {
    include: { branch: { select: { id: true, code: true, name: true } } },
    orderBy: { branch: { code: 'asc' } },
  },
  createdBy: { select: { id: true, name: true } },
  // The price document: the newest price list.
  documents: {
    where: { kind: ContactDocumentKind.PRICE_LIST },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 1,
    select: { id: true, name: true, file: { select: fileLinkSelect } },
  },
} satisfies Prisma.ContactInclude;

export type ContactRow = Prisma.ContactGetPayload<{
  include: typeof contactInclude;
}>;

/** How a contact is named in the audit log and messages. */
export const contactLabel = (row: { name: string; phone: string }) =>
  `${row.name} (${row.phone})`;

/** Roles as words, for the audit log and exports: "customer, supplier". */
export function roleWords(row: {
  isCustomer: boolean;
  isSupplier: boolean;
  isUsedSeller: boolean;
  isOnline: boolean;
}): string {
  return [
    row.isCustomer && 'customer',
    row.isSupplier && 'supplier',
    row.isUsedSeller && 'used-device seller',
    row.isOnline && 'online',
  ]
    .filter(Boolean)
    .join(', ');
}

export const ORIGIN_WORDS: Record<ContactOrigin, string> = {
  POS: 'the POS',
  ORDER_CONFIRMATION_ONLINE: 'order confirmation (online)',
  ORDER_CONFIRMATION_OFFLINE: 'order confirmation (offline)',
  PURCHASE: 'a purchase',
  PEOPLE_CUSTOMER: 'People (customer)',
  PEOPLE_SUPPLIER: 'People (supplier)',
  STOREFRONT: 'the storefront',
  IMPORT: 'an import',
  MIGRATION: 'the old system',
};

/** Money as the API sends it. */
export const money = (value: Prisma.Decimal | null) =>
  value === null ? null : value.toFixed(4);
