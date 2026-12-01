import type { PrismaClient } from '@prisma/client';
import { PERMISSIONS } from '../../common/constants/permissions.constants.js';

/**
 * Makes the `permissions` table match the catalog in code: adds new
 * permissions, refreshes descriptions, and deletes permissions no longer in
 * code (which also unlinks them from roles: nothing checks them any more).
 *
 * Idempotent and safe to run from several instances at once. Runs on app
 * startup (RolesService) and in the seed.
 */
export async function syncPermissionCatalog(
  prisma: PrismaClient,
): Promise<void> {
  await prisma.permission.createMany({
    data: PERMISSIONS.map((p) => ({ ...p })),
    skipDuplicates: true,
  });
  for (const { name, module, description } of PERMISSIONS) {
    await prisma.permission.updateMany({
      where: {
        name,
        OR: [
          { module: { not: module } },
          { description: { not: description } },
        ],
      },
      data: { module, description },
    });
  }
  await prisma.permission.deleteMany({
    where: { name: { notIn: PERMISSIONS.map((p) => p.name) } },
  });
}
