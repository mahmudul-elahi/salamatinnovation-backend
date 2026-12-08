import { PrismaClient } from '@prisma/client';
import type { Permission } from '../../src/common/constants/permissions.constants.js';

interface RoleSeed {
  name: string;
  description: string;
  permissions: Permission[];
}

/**
 * Example roles for local development. In a real deployment the super admin
 * creates roles through the API (POST /api/roles), so none are seeded there.
 */
export const DEMO_ROLES = [
  {
    name: 'Store Manager',
    description:
      'Runs day-to-day operations of the branches they are assigned to',
    permissions: [
      'employees:read',
      'employees:write',
      'departments:read',
      'designations:read',
      'employee_statuses:read',
      'work_shifts:read',
      'attendance:read',
      'attendance:write',
      'attendance:review',
      'attendance:export',
      'leave:read',
      'leave:write',
      'leave:review',
      'events:read',
      'announcements:read',
      'assets:read',
      'roles:read',
      'branches:read',
      'policies:read',
      'payment_methods:read',
      // The media library, but not its locked folders.
      'files:read',
      'files:write',
      'contacts:read',
      'contacts:write',
      'partners:read',
      // Keeps product details up to date; prices and the online stores are
      // the owners' (prices:write, products:publish).
      'categories:read',
      'brands:read',
      'attributes:read',
      'products:read',
      'products:write',
      'specifications:read',
      'specifications:write',
      'seo:read',
      'care_plans:read',
      'gifts:read',
      'barcodes:read',
      'barcodes:write',
      'barcodes:delete',
      // Runs the branch's stock; what it cost is the owners' (inventory:costs).
      'inventory:read',
      'inventory:write',
      'stock_transfers:read',
      'stock_transfers:write',
      'stock_transfers:approve',
      'stock_transfers:cancel',
      'stock_transfers:delete',
      'stock_adjustments:read',
      'stock_adjustments:write',
      'stock_adjustments:approve',
      'stock_adjustments:cancel',
      'stock_adjustments:delete',
      // Collects dues, pays suppliers and undoes mistakes in the branch;
      // the books themselves (accounts, manual entries) are the accountant's.
      'payments:read',
      'payments:receive',
      'payments:send',
      'payments:void',
      'ledgers:read',
      'ledgers:export',
      // Runs the branch's daily costs and sends cash on; what directors put
      // in and take out is the accountant's.
      'expenses:read',
      'expenses:write',
      'expenses:delete',
      'expense_categories:read',
      'incomes:read',
      'incomes:write',
      'income_categories:read',
      'cash_transfers:read',
      'cash_transfers:write',
      'cash_transfers:approve',
      'cash_transfers:cancel',
      'cash_transfers:delete',
      'purchases:read',
      'purchases:write',
      'purchases:delete',
      'purchases:export',
      'purchase_returns:read',
      'purchase_returns:write',
      'purchase_returns:delete',
      'purchase_returns:export',
      'sales:read',
      'sales:write',
      'sales:delete',
      'sales:export',
      'orders:read',
      'orders:write',
      'orders:delete',
      'orders:status',
      'orders:approve',
      'orders:receive',
      'order_confirmations:read',
      'order_confirmations:write',
      'order_confirmations:delete',
      'online_customers:read',
      'sale_returns:read',
      'sale_returns:write',
      'sale_returns:delete',
      'sale_returns:export',
      'warranties:read',
      'warranties:write',
      'warranties:delete',
      'product_verifications:read',
      'product_verifications:write',
      'product_verifications:delete',
      'reports:read',
      'reports:export',
      'statements:read',
      'statements:export',
      // Reopening a locked day is the accountant's.
      'dashboard:read',
      'profit:read',
      'profit:export',
      'closing:read',
      'closing:export',
      'closing:write',
      'closing:approve',
      'bank_records:read',
      'bank_records:write',
      'bank_records:delete',
      'bank_records:reconcile',
    ],
  },
  {
    name: 'Cashier',
    description: 'Operates the point of sale in their assigned branch',
    // Finds and adds customers at the counter, looks products up, sees the
    // gifts and care plans that go with them.
    permissions: [
      'contacts:read',
      'contacts:write',
      'products:read',
      'care_plans:read',
      'gifts:read',
      'inventory:read',
      // Sells, collects dues and prints the receipt.
      'sales:read',
      'sales:write',
      'sales:export',
      'orders:read',
      'orders:status',
      'orders:approve',
      'order_confirmations:read',
      'order_confirmations:write',
      'online_customers:read',
      'sale_returns:read',
      'sale_returns:write',
      'sale_returns:export',
      'warranties:read',
      'warranties:write',
      'payments:read',
      'payments:receive',
      // Today's figures, not the history; counts the drawer.
      'statements:read',
      'statements:export',
      'closing:read',
      'closing:write',
    ],
  },
  {
    name: 'Inventory Clerk',
    description:
      'Receives, counts and transfers stock in their assigned branch',
    // Labels what comes in, drafts transfers and adjustments; a manager
    // approves them.
    permissions: [
      'products:read',
      'barcodes:read',
      'barcodes:write',
      'barcodes:delete',
      'inventory:read',
      'stock_transfers:read',
      'stock_transfers:write',
      'stock_adjustments:read',
      'purchases:read',
      'purchases:write',
      'purchase_returns:read',
      'purchase_returns:write',
      'stock_adjustments:write',
    ],
  },
  {
    name: 'Accountant',
    description: 'Reviews financial records and reports across every branch',
    permissions: [
      'employees:read',
      'departments:read',
      'designations:read',
      'employee_statuses:read',
      'work_shifts:read',
      'attendance:read',
      'attendance:export',
      'leave:read',
      'assets:read',
      'salaries:read',
      'payroll:read',
      'payroll:approve',
      'payroll:pay',
      'branches:read',
      'branches:access_all',
      'payment_methods:read',
      'payment_methods:write',
      'inventory:read',
      'inventory:costs',
      'stock_transfers:read',
      'stock_adjustments:read',
      'payments:read',
      'payments:receive',
      'payments:send',
      'payments:void',
      'ledgers:read',
      'ledgers:export',
      'accounting:read',
      'accounting:write',
      'expenses:read',
      'expenses:write',
      'expenses:delete',
      'expense_categories:read',
      'expense_categories:write',
      'expense_categories:delete',
      'incomes:read',
      'incomes:write',
      'incomes:delete',
      'income_categories:read',
      'income_categories:write',
      'income_categories:delete',
      'deposits:read',
      'deposits:write',
      'deposits:delete',
      'withdrawals:read',
      'withdrawals:write',
      'withdrawals:delete',
      'directors:read',
      'directors:export',
      'cash_transfers:read',
      'cash_transfers:write',
      'cash_transfers:approve',
      'cash_transfers:cancel',
      'cash_transfers:delete',
      'purchases:read',
      'purchases:export',
      'purchase_returns:read',
      'purchase_returns:export',
      'sales:read',
      'sales:export',
      'orders:read',
      'order_confirmations:read',
      'sale_returns:read',
      'sale_returns:export',
      'reports:read',
      'reports:export',
      'statements:read',
      'statements:export',
      'dashboard:read',
      'profit:read',
      'profit:export',
      'closing:read',
      'closing:export',
      'closing:write',
      'closing:approve',
      'closing:reopen',
      'bank_records:read',
      'bank_records:write',
      'bank_records:delete',
      'bank_records:reconcile',
    ],
  },
  {
    name: 'HR Manager',
    description:
      'Hires, edits and removes staff in every branch, manages salaries, HR records and the HR lists, and manages accounts without an employee profile',
    permissions: [
      'employees:read',
      'employees:write',
      'employees:delete',
      'employees:read_sensitive',
      'employee_documents:read',
      'employee_documents:write',
      'salaries:read',
      'salaries:write',
      'payroll:read',
      'payroll:write',
      'payroll:settings',
      'departments:read',
      'departments:write',
      'designations:read',
      'designations:write',
      'employee_statuses:read',
      'employee_statuses:write',
      'work_shifts:read',
      'attendance:read',
      'attendance:write',
      'attendance:delete',
      'attendance:review',
      'attendance:export',
      'leave:read',
      'leave:write',
      'leave:review',
      'leave:manage',
      'holidays:write',
      'events:read',
      'events:write',
      'announcements:read',
      'announcements:write',
      'assets:read',
      'assets:write',
      'work_shifts:write',
      'roles:read',
      'users:read',
      'users:write',
      'users:delete',
      'branches:read',
      'branches:access_all',
    ],
  },
] as const satisfies readonly RoleSeed[];

export type DemoRoleName = (typeof DEMO_ROLES)[number]['name'];
export type SeededRoles = Record<DemoRoleName, { id: string }>;

/**
 * Idempotent: creates each demo role, with its permissions, only if no role
 * of that name exists. Existing roles are left exactly as they are, since
 * roles are edited at runtime.
 */
export async function seedDemoRoles(
  prisma: PrismaClient,
): Promise<SeededRoles> {
  console.log('[SEED] Seeding demo roles...');

  const roles = {} as SeededRoles;
  for (const { name, description, permissions } of DEMO_ROLES) {
    const existing = await prisma.role.findUnique({ where: { name } });
    if (existing) {
      roles[name] = existing;
      continue;
    }

    const linked = await prisma.permission.findMany({
      where: { name: { in: [...permissions] } },
      select: { id: true },
    });
    roles[name] = await prisma.role.create({
      data: {
        name,
        description,
        permissions: {
          create: linked.map((p) => ({ permissionId: p.id })),
        },
      },
    });
    console.log(
      `[SEED] Role "${name}" created with ${linked.length} permissions.`,
    );
  }
  return roles;
}
