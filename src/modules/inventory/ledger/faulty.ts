import { ConflictException } from '@nestjs/common';
import { type Prisma, SerialEventType, SerialStatus } from '@prisma/client';
import type { LedgerSource } from './ledger.js';
import { STATUS_WORDS } from './serials.js';

/**
 * Sold units that came back faulty: they become DAMAGED at the branch
 * without entering its stock. `undo` makes them sold again.
 */
export async function moveFaultyUnits(
  tx: Prisma.TransactionClient,
  source: LedgerSource,
  branchId: string,
  unitIds: string[],
  undo = false,
): Promise<void> {
  if (unitIds.length === 0) return;
  const [from, to] = undo
    ? [SerialStatus.DAMAGED, SerialStatus.SOLD]
    : [SerialStatus.SOLD, SerialStatus.DAMAGED];
  const units = await tx.$queryRaw<{ serial: string; status: SerialStatus }[]>`
    SELECT serial, status FROM serial_units WHERE id = ANY(${unitIds}::text[])
    ORDER BY serial FOR UPDATE`;
  const wrong = units.find((unit) => unit.status !== from);
  if (wrong) {
    throw new ConflictException(
      `Serial ${wrong.serial} is ${STATUS_WORDS[wrong.status]}, not ${STATUS_WORDS[from]}.`,
    );
  }
  await tx.serialUnit.updateMany({
    where: { id: { in: unitIds } },
    data: { status: to, branchId },
  });
  await tx.serialEvent.createMany({
    data: unitIds.map((serialUnitId) => ({
      serialUnitId,
      type: undo
        ? SerialEventType.SALE_RETURN_UNDONE
        : SerialEventType.SALE_RETURNED,
      ...(undo ? { fromBranchId: branchId } : { toBranchId: branchId }),
      sourceType: source.type,
      sourceId: source.id,
      details: {
        ...source.details,
        faulty: true,
      } as Prisma.InputJsonObject,
      createdById: source.userId,
    })),
  });
}
