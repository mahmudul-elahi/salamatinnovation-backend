import { ContactOrigin, ContactType, type Prisma } from '@prisma/client';

/** Roles a contact may have; the list filter `role`. */
export const CONTACT_ROLES = ['customer', 'supplier', 'used_seller'] as const;
export type ContactRole = (typeof CONTACT_ROLES)[number];

export const CONTACT_TYPES = Object.values(ContactType);
export type { ContactType };

/** Origins a request may give; STOREFRONT, IMPORT and MIGRATION are set by the app. */
export const CREATABLE_ORIGINS = [
  ContactOrigin.POS,
  ContactOrigin.ORDER_CONFIRMATION_ONLINE,
  ContactOrigin.ORDER_CONFIRMATION_OFFLINE,
  ContactOrigin.PURCHASE,
  ContactOrigin.PEOPLE_CUSTOMER,
  ContactOrigin.PEOPLE_SUPPLIER,
] as const;

interface Start {
  type: ContactType;
  isCustomer: boolean;
  isSupplier: boolean;
  isOnline: boolean;
}

const SUPPLIER: Start = {
  type: ContactType.SUPPLIER,
  isCustomer: false,
  isSupplier: true,
  isOnline: false,
};
const OFFLINE: Start = {
  type: ContactType.OFFLINE_CUSTOMER,
  isCustomer: true,
  isSupplier: false,
  isOnline: false,
};
const ONLINE: Start = {
  type: ContactType.ONLINE_CUSTOMER,
  isCustomer: true,
  isSupplier: false,
  isOnline: true,
};

/** Type and first role of a contact made from a screen (the frontend's rule). */
export const ORIGIN_START: Record<
  Exclude<ContactOrigin, 'IMPORT' | 'MIGRATION'>,
  Start
> = {
  POS: OFFLINE,
  ORDER_CONFIRMATION_OFFLINE: OFFLINE,
  PEOPLE_CUSTOMER: OFFLINE,
  ORDER_CONFIRMATION_ONLINE: ONLINE,
  STOREFRONT: ONLINE,
  PURCHASE: SUPPLIER,
  PEOPLE_SUPPLIER: SUPPLIER,
};

/** Type and roles of an imported row. */
export function importStart(roles: {
  customer: boolean;
  supplier: boolean;
}): Start {
  return {
    type:
      roles.supplier && !roles.customer
        ? ContactType.SUPPLIER
        : ContactType.OFFLINE_CUSTOMER,
    isCustomer: roles.customer,
    isSupplier: roles.supplier,
    isOnline: false,
  };
}

export function roleWhere(role: ContactRole): Prisma.ContactWhereInput {
  switch (role) {
    case 'customer':
      return { isCustomer: true };
    case 'supplier':
      return { isSupplier: true };
    case 'used_seller':
      return { isUsedSeller: true };
  }
}

/** "Supplier" / "Online customer" / "Offline customer" for exports. */
export const TYPE_LABELS: Record<ContactType, string> = {
  SUPPLIER: 'Supplier',
  ONLINE_CUSTOMER: 'Online customer',
  OFFLINE_CUSTOMER: 'Offline customer',
};
