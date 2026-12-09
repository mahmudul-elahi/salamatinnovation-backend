import { UserKind } from '@prisma/client';
import { normalizePhone } from '../../../src/common/validation/phone.js';
import { date, text, type ImportStep } from '../lib/context.js';
import { LEGACY_PERMISSIONS } from '../permission-map.js';

interface Role {
  id: number;
  name: string;
  is_admin: number;
  created_at: Date | null;
}

interface User {
  id: number;
  name: string;
  email: string;
  title: string | null;
  password: string;
  phone: string | null;
  timezone: string | null;
  role: string;
  status: string;
  is_employee: number;
  is_admin: number;
  created_at: Date | null;
  deleted_at: Date | null;
}

/**
 * Staff accounts only: users who are employees, directors or the admin, or
 * who hold a role or a shop. The rest are storefront customers (the
 * online-store step). Laravel's bcrypt hashes are kept, so passwords work.
 */
const STAFF = `u.is_employee = 1 OR u.role IN ('admin', 'director')
  OR EXISTS (SELECT 1 FROM role_user r WHERE r.user_id = u.id)
  OR EXISTS (SELECT 1 FROM tenant_user t WHERE t.user_id = u.id)`;

const NO_ACCESS_ROLE = 'No access (imported)';

export const usersRolesStep: ImportStep = {
  name: 'users',
  description: 'roles, permissions, staff users, their shops',
  async run({ prisma, legacy, ids, report }) {
    // ------------------------------------------------------------ roles
    const catalog = new Map(
      (
        await prisma.permission.findMany({ select: { id: true, name: true } })
      ).map((p) => [p.name, p.id]),
    );
    const grants = await legacy.rows<{ role_id: number; name: string }>(
      `SELECT pr.role_id, p.name FROM permission_role pr
       JOIN permissions p ON p.id = pr.permission_id`,
    );
    const roles = await legacy.rows<Role>('SELECT * FROM roles ORDER BY id');
    for (const role of roles) {
      if (role.is_admin) {
        // Its holders become super admins' equals: see the users below.
        report.count('roles (admin role, not imported)');
        continue;
      }
      if (await ids.get('roles', role.id)) {
        report.count('roles (already imported)');
        continue;
      }
      const names = new Set<string>();
      for (const g of grants.filter((g) => g.role_id === role.id)) {
        const mapped = LEGACY_PERMISSIONS[g.name];
        if (!mapped) {
          report.problem(
            'Laravel permission with no new name',
            `${g.name} (role ${role.name})`,
          );
          continue;
        }
        for (const n of mapped) names.add(n);
      }
      let name = text(role.name, 100) ?? `Role ${role.id}`;
      if (await prisma.role.findUnique({ where: { name } })) {
        name = `${name} (imported)`;
        report.problem('Role name taken: renamed', name);
      }
      const created = await prisma.role.create({
        data: {
          name,
          description: 'Imported from the old system',
          createdAt: date(role.created_at) ?? undefined,
          permissions: {
            create: [...names].map((n) => ({ permissionId: catalog.get(n)! })),
          },
        },
      });
      await ids.set('roles', role.id, created.id);
      report.count('roles');
    }

    // ------------------------------------------------------------ users
    const superAdmin = await prisma.user.findFirst({
      where: { isSuperAdmin: true },
      select: { id: true },
    });
    const roleOf = new Map<number, number[]>();
    for (const r of await legacy.rows<{ user_id: number; role_id: number }>(
      'SELECT user_id, role_id FROM role_user ORDER BY role_id',
    )) {
      roleOf.set(r.user_id, [...(roleOf.get(r.user_id) ?? []), r.role_id]);
    }
    const shopsOf = new Map<number, number[]>();
    for (const r of await legacy.rows<{ user_id: number; tenant_id: number }>(
      'SELECT user_id, tenant_id FROM tenant_user',
    )) {
      shopsOf.set(r.user_id, [...(shopsOf.get(r.user_id) ?? []), r.tenant_id]);
    }

    // Every account needs a role; ones without get this empty one until
    // the owner gives them a real one.
    const noAccess =
      (await prisma.role.findUnique({ where: { name: NO_ACCESS_ROLE } })) ??
      (await prisma.role.create({
        data: {
          name: NO_ACCESS_ROLE,
          description:
            'Imported accounts that had no role in the old system. Give them a real one.',
        },
      }));

    const users = await legacy.rows<User>(
      `SELECT u.* FROM users u WHERE ${STAFF} ORDER BY u.id`,
    );
    for (const u of users) {
      if (await ids.get('users', u.id)) {
        report.count('users (already imported)');
        continue;
      }
      // Laravel's admin is this system's super admin (made by the seed).
      if (u.is_admin || u.role === 'admin') {
        if (!superAdmin) throw new Error('Run the seed first: no super admin.');
        await ids.set('users', u.id, superAdmin.id);
        report.count('users (admin → super admin)');
        continue;
      }
      if (u.role === 'dealer') {
        report.problem(
          'Dealer account not imported (a partner now)',
          `${u.name} <${u.email}>`,
        );
        continue;
      }
      const roleIds = roleOf.get(u.id) ?? [];
      if (roleIds.length > 1) {
        report.problem(
          'User with several roles: kept the first',
          `${u.email}: roles ${roleIds.join(', ')}`,
        );
      }
      const roleId =
        (roleIds.length ? await ids.get('roles', roleIds[0]) : null) ??
        noAccess.id;
      const branchIds: string[] = [];
      for (const t of shopsOf.get(u.id) ?? []) {
        const id = await ids.get('tenants', t);
        if (id) branchIds.push(id);
      }
      const email = u.email.trim().toLowerCase();
      const rawPhone = text(u.phone);
      const phone = rawPhone ? normalizePhone(rawPhone) : null;
      if (rawPhone && !phone) {
        report.problem(
          'Phone not a valid number: left empty',
          `${email}: ${u.phone}`,
        );
      }
      const taken = await prisma.user.findUnique({ where: { email } });
      if (taken) {
        report.problem(
          'Email already in use: linked to the existing account',
          email,
        );
        await ids.set('users', u.id, taken.id);
        continue;
      }
      const created = await prisma.user.create({
        data: {
          email,
          password: u.password,
          name: text(u.name, 191) ?? email,
          phone,
          title: text(u.title, 100),
          kind: u.role === 'director' ? UserKind.DIRECTOR : UserKind.STAFF,
          timezone: text(u.timezone),
          isActive: u.status === 'active' && !u.deleted_at,
          deletedAt: date(u.deleted_at),
          roleId,
          createdAt: date(u.created_at) ?? undefined,
          branches: { create: branchIds.map((branchId) => ({ branchId })) },
        },
      });
      await ids.set('users', u.id, created.id);
      report.count(
        u.role === 'director' ? 'users (directors)' : 'users (staff)',
      );
      if (roleId === noAccess.id) {
        report.problem(
          `No role in the old system: given "${NO_ACCESS_ROLE}"`,
          `${email}${u.role === 'director' ? ' (director)' : ''}`,
        );
      }
    }
  },
};
