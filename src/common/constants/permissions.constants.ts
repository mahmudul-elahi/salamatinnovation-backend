export interface PermissionDefinition {
  /** `resource:action`, e.g. `employees:read`. */
  name: string;
  /** Groups permissions in admin screens. */
  module: string;
  description: string;
}

/**
 * Every permission the app checks. `@RequirePermissions()` only accepts these
 * names, and the seed syncs this list into the `permissions` table, so a new
 * permission is added here and nowhere else.
 */
export const PERMISSIONS = [
  {
    name: 'employees:read',
    module: 'employees',
    description: 'View employees in your branches (salary needs salaries:read)',
  },
  {
    name: 'employees:write',
    module: 'employees',
    description:
      'Add employees and edit them, including their role and branches',
  },
  {
    name: 'employees:delete',
    module: 'employees',
    description: 'Delete employees, which ends their access',
  },
  {
    name: 'employees:read_sensitive',
    module: 'employees',
    description: 'See employee NID and TIN numbers (also needs employees:read)',
  },
  {
    name: 'employee_documents:read',
    module: 'employees',
    description: 'View and download documents on employee records',
  },
  {
    name: 'employee_documents:write',
    module: 'employees',
    description: 'Upload and delete documents on employee records',
  },
  {
    name: 'salaries:read',
    module: 'employees',
    description: 'See employee salaries and salary history',
  },
  {
    name: 'salaries:write',
    module: 'employees',
    description: 'Set employee salaries (also needs employees:write)',
  },
  {
    name: 'departments:read',
    module: 'employees',
    description: 'View departments',
  },
  {
    name: 'departments:write',
    module: 'employees',
    description: 'Create, rename and delete departments',
  },
  {
    name: 'designations:read',
    module: 'employees',
    description: 'View designations (job titles)',
  },
  {
    name: 'designations:write',
    module: 'employees',
    description: 'Create, rename and delete designations',
  },
  {
    name: 'employee_statuses:read',
    module: 'employees',
    description: 'View employee statuses',
  },
  {
    name: 'employee_statuses:write',
    module: 'employees',
    description: 'Create, rename and delete employee statuses',
  },
  {
    name: 'work_shifts:read',
    module: 'employees',
    description: 'View work shifts',
  },
  {
    name: 'work_shifts:write',
    module: 'employees',
    description: 'Create, rename and delete work shifts',
  },
  {
    name: 'users:read',
    module: 'users',
    description:
      'View every sign-in account in your branches: staff, directors and accounts without an employee profile',
  },
  {
    name: 'users:write',
    module: 'users',
    description:
      'Add and edit accounts without an employee profile, and give several accounts a role at once',
  },
  {
    name: 'users:delete',
    module: 'users',
    description: 'Delete and restore accounts without an employee profile',
  },
  {
    name: 'settings:read',
    module: 'settings',
    description:
      'View company and branch settings, email included (secret values are never shown)',
  },
  {
    name: 'settings:write',
    module: 'settings',
    description:
      'Change company and branch settings, including email delivery and security rules such as required two-step sign-in',
  },
  {
    name: 'policies:read',
    module: 'settings',
    description: 'View policy texts (returns, warranty, privacy, terms…)',
  },
  {
    name: 'policies:write',
    module: 'settings',
    description: 'Write and delete policy texts, shared or per online store',
  },
  {
    name: 'payment_methods:read',
    module: 'settings',
    description:
      'View payment methods with their account numbers and owners (picking one at the till needs no permission)',
  },
  {
    name: 'payment_methods:write',
    module: 'settings',
    description: 'Add, edit, deactivate and delete payment methods',
  },
  {
    name: 'contacts:read',
    module: 'contacts',
    description:
      'View customers and suppliers, their documents, addresses and timeline',
  },
  {
    name: 'contacts:write',
    module: 'contacts',
    description:
      'Add and edit customers and suppliers: notes, ratings, documents, addresses, import',
  },
  {
    name: 'contacts:delete',
    module: 'contacts',
    description: 'Delete and restore customers and suppliers',
  },
  {
    name: 'partners:read',
    module: 'contacts',
    description:
      'View dealers, retailers, B2B buyers, franchises and applications',
  },
  {
    name: 'partners:write',
    module: 'contacts',
    description:
      'Add and edit partners, change their status and tier, approve or reject applications',
  },
  {
    name: 'partners:delete',
    module: 'contacts',
    description: 'Delete partners and applications',
  },
  {
    name: 'email_templates:read',
    module: 'settings',
    description: 'View the emails the app sends and preview them',
  },
  {
    name: 'email_templates:write',
    module: 'settings',
    description:
      'Change the subject and text of the emails the app sends, or reset them to the default',
  },
  {
    name: 'files:read',
    module: 'files',
    description: 'Browse the media library',
  },
  {
    name: 'files:write',
    module: 'files',
    description:
      'Upload to the media library, edit names and alt text, create and move folders',
  },
  {
    name: 'files:delete',
    module: 'files',
    description: 'Delete media files and folders',
  },
  {
    name: 'files:locked',
    module: 'files',
    description:
      'Open locked media folders, and lock or unlock folders (also needs files:read / files:write)',
  },
  {
    name: 'audit_logs:read',
    module: 'audit',
    description:
      'See the audit log: who created, changed or deleted what, and when, in every branch',
  },
  {
    name: 'roles:read',
    module: 'roles',
    description: 'View system roles and permissions',
  },
  {
    name: 'roles:write',
    module: 'roles',
    description: 'Manage roles and assign permissions',
  },
  {
    name: 'branches:read',
    module: 'branches',
    description: 'View branches',
  },
  {
    name: 'branches:write',
    module: 'branches',
    description: 'Create, update and deactivate branches',
  },
  {
    name: 'branches:access_all',
    module: 'branches',
    description:
      'Work in every branch without being assigned to it (cross-branch reports)',
  },
] as const satisfies readonly PermissionDefinition[];

export type Permission = (typeof PERMISSIONS)[number]['name'];
