import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export const refSelect = {
  select: { id: true, name: true },
  orderBy: { name: 'asc' },
} as const;

/** `connect` on create, `set` on update; unchanged when left out. */
export const links = (ids: string[] | undefined, isNew: boolean) =>
  ids && { [isNew ? 'connect' : 'set']: ids.map((id) => ({ id })) };

export async function assertDepartments(tx: Tx, ids?: string[]): Promise<void> {
  if (!ids?.length) return;
  const found = await tx.department.count({ where: { id: { in: ids } } });
  if (found < ids.length) {
    throw new BadRequestException('departmentIds: unknown department.');
  }
}

/** Active employees it is for; everyone when nothing is chosen. */
export async function audienceIds(
  tx: Pick<Tx, 'employee'>,
  departmentIds: string[],
  employeeIds: string[] = [],
): Promise<string[]> {
  const rows = await tx.employee.findMany({
    where: {
      user: { isActive: true, deletedAt: null },
      ...(departmentIds.length + employeeIds.length > 0 && {
        OR: [
          { departmentId: { in: departmentIds } },
          { userId: { in: employeeIds } },
        ],
      }),
    },
    select: { userId: true },
  });
  return rows.map((row) => row.userId);
}
