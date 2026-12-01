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
