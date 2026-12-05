import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  type Prisma,
  SerialEventType,
  SerialStatus,
  TrackingMode,
} from '@prisma/client';
import type { Decimal } from 'decimal.js';
import { randomSerial } from './serials.js';

export interface GenerateSerials {
  variantId: string;
  /** The branch printing the labels. */
  branchId: string;
  /** Serial numbers typed in (normalized), or else `count` random ones. */
  serials?: readonly string[];
  count?: number;
  mrp: Decimal | null;
  userId: string;
}

/** Fresh random numbers tried before giving up (a clash is one in billions). */
const ATTEMPTS = 5;

/**
 * Records serial labels printed before the goods arrive (Laravel
 * product-barcode-generate for serials): GENERATED units of one variant,
 * which become stock when a purchase or opening stock receives them.
 * Returns the units in the order made.
 */
export async function generateSerials(
  tx: Prisma.TransactionClient,
  input: GenerateSerials,
): Promise<{ id: string; serial: string }[]> {
  const variant = await tx.productVariant.findUnique({
    where: { id: input.variantId },
    select: {
      sku: true,
      product: { select: { tracking: true, deletedAt: true } },
    },
  });
  if (!variant || variant.product.deletedAt) {
    throw new BadRequestException(`Variant ${input.variantId} not found.`);
  }
  if (variant.product.tracking !== TrackingMode.SERIAL) {
    throw new BadRequestException(
      `${variant.sku} is not tracked by serial number.`,
    );
  }

  let serials = input.serials ? [...input.serials] : [];
  if (input.serials) {
    if (new Set(serials).size !== serials.length) {
      throw new BadRequestException('A serial number is listed twice.');
    }
    const taken = await tx.serialUnit.findMany({
      where: { serial: { in: serials } },
      select: { serial: true },
      orderBy: { serial: 'asc' },
      take: 10,
    });
    if (taken.length) {
      throw new ConflictException(
        `Serial number(s) already recorded: ${taken.map((t) => t.serial).join(', ')}.`,
      );
    }
  } else {
    const count = input.count ?? 0;
    for (let attempt = 1; serials.length < count; attempt++) {
      if (attempt > ATTEMPTS) {
        throw new ConflictException(
          'Could not make unique serial numbers; try again.',
        );
      }
      const wanted = new Set(serials);
      while (wanted.size < count) wanted.add(randomSerial());
      const taken = new Set(
        (
          await tx.serialUnit.findMany({
            where: { serial: { in: [...wanted] } },
            select: { serial: true },
          })
        ).map((t) => t.serial),
      );
      serials = [...wanted].filter((s) => !taken.has(s));
    }
  }
  if (serials.length === 0) {
    throw new BadRequestException('Give serial numbers or a count.');
  }

  const units = await tx.serialUnit.createManyAndReturn({
    data: serials.map((serial) => ({
      serial,
      variantId: input.variantId,
      branchId: input.branchId,
      status: SerialStatus.GENERATED,
      mrp: input.mrp?.toFixed(4) ?? null,
      generatedById: input.userId,
    })),
    select: { id: true, serial: true },
  });
  await tx.serialEvent.createMany({
    data: units.map((unit) => ({
      serialUnitId: unit.id,
      type: SerialEventType.GENERATED,
      toBranchId: input.branchId,
      details: input.mrp ? { mrp: input.mrp.toFixed(2) } : {},
      createdById: input.userId,
    })),
  });
  const order = new Map(serials.map((serial, index) => [serial, index]));
  return units.sort((a, b) => order.get(a.serial)! - order.get(b.serial)!);
}
