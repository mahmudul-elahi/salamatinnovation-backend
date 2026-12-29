import type { UserWithPermissions } from '../../src/modules/users/users.service.js';

export function makeUser(
  overrides: Partial<UserWithPermissions> = {},
): UserWithPermissions {
  const now = new Date('2026-01-01T00:00:00Z');
  return {
    id: 'user-1',
    email: 'jane@example.com',
    password: 'hashed',
    name: 'Jane Doe',
    phone: null,
    kind: 'STAFF',
    title: null,
    photoFileId: null,
    timezone: null,
    isActive: true,
    totpSecret: null,
    totpEnabledAt: null,
    totpLastStep: null,
    tokenVersion: 0,
    isSuperAdmin: null,
    roleId: 'role-1',
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    apiClient: null,
    role: {
      id: 'role-1',
      name: 'Store Manager',
      description: null,
      createdAt: now,
      updatedAt: now,
      permissions: [
        {
          roleId: 'role-1',
          permissionId: 'perm-1',
          permission: {
            id: 'perm-1',
            name: 'employees:read',
            description: null,
            module: 'users',
            createdAt: now,
            updatedAt: now,
          },
        },
      ],
    },
    branches: [
      { branch: { id: 'branch-1', code: 'GUL-01', name: 'Gulshan Branch' } },
    ],
    ...overrides,
  };
}
