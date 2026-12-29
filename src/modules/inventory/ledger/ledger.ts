import { BadRequestException, ConflictException } from '@nestjs/common';
import {
  Prisma,
  TrackingMode,
  SerialEventType,
  SerialStatus,
  StockReason,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import {
  issueFrom,
  type LevelState,
  receiveInto,
  roundCost,
} from './costing.js';
import {
  IN_REASONS,
  ISSUE_EVENT,
  NEW_UNIT_REASONS,
  OUT_REASONS,
  RECEIPT_EVENT,
  RECEIVABLE,
  STATUS_AFTER_ISSUE,
  STATUS_WORDS,
} from './serials.js';

type Tx = Prisma.TransactionClient;

/** The document behind a stock change. */
export interface LedgerSource {
  /** e.g. "STOCK_TRANSFER", "STOCK_ADJUSTMENT", later "PURCHASE", "SALE". */
  type: string;
  id: string;
  /** Who did it (null for system jobs). */
  userId: string | null;
  /** Kept on each serial event, e.g. { number: "ST-000012" }. */
  details?: Record<string, Prisma.InputJsonValue | null>;
}

/** Units coming into a branch. */
export interface StockIn {
  kind: 'in';
  branchId: string;
  variantId: string;
  reason: StockReason;
  quantity: number;
  /**
   * What each unit cost. Null: a serial unit's own cost when it has one,
   * else the branch's average.
   */
  unitCost: Decimal | null;
  /** Serial products: one serial number per unit (normalized). */
  serials?: readonly string[];
  sourceLineId?: string;
}

/** Units leaving a branch. */
export interface StockOut {
  kind: 'out';
  branchId: string;
  variantId: string;
  reason: StockReason;
  quantity: number;
  /** Serial products: the units, one per unit of quantity. */
  serialUnitIds?: readonly string[];
  /**
   * What the units cost together, when known (a purchase being undone);
   * otherwise they leave at the average. Serial units have their own cost.
   */
  totalCost?: Decimal;
  sourceLineId?: string;
}

/** Units sent from one branch to another, at their cost. */
export interface StockMove {
  kind: 'move';
  fromBranchId: string;
  toBranchId: string;
  variantId: string;
  quantity: number;
  serialUnitIds?: readonly string[];
  sourceLineId?: string;
}

export type StockEntry = StockIn | StockOut | StockMove;

export interface PostOptions {
  /** The inventory setting: sell or move stock a branch does not hold. */
  allowNegativeStock: boolean;
}

export interface PostResult {
  /**
   * Per entry, in the order given: what its units cost together (coming
   * in: the cost added; going out or moved: the cost taken out).
   */
  costs: Decimal[];
  /** Branch ID to the variants whose stock changed there. */
  touched: Map<string, Set<string>>;
  /** Every level that changed: the count before and after. */
  counts: {
    branchId: string;
    variantId: string;
    before: number;
    after: number;
  }[];
}

interface UnitRow {
  id: string;
  serial: string;
  variantId: string;
  branchId: string | null;
  status: SerialStatus;
  unitCost: Decimal | null;
  /** Its label was printed for this variant ahead of the goods. */
  isLabel: boolean;
}

interface VariantRow {
  id: string;
  sku: string;
  tracking: TrackingMode;
}

const key = (branchId: string, variantId: string) => `${branchId}|${variantId}`;

const toDecimal = (value: { toString(): string }) =>
  new Decimal(value.toString());

/** Entries coming in first, so a document that adds and takes out nets. */
const ORDER: Record<StockEntry['kind'], number> = { in: 0, move: 1, out: 2 };

/**
 * Posts stock changes in the caller's transaction: checks every unit and
 * count, writes the movements and serial history, and keeps each branch's
 * level and average cost.
 *
 * Locks, always in this order so two postings never wait on each other:
 * the serial units named (by serial number), then the levels touched (by
 * branch and variant). A unit no longer where it should be, or a count
 * that would go below 0, is a 409 naming the serial number or SKU; a
 * malformed entry is a 400.
 */
export async function postStock(
  tx: Tx,
  source: LedgerSource,
  entries: readonly StockEntry[],
  options: PostOptions,
): Promise<PostResult> {
  const variants = await loadVariants(tx, entries);
  checkEntries(entries, variants);

  const units = await lockUnits(tx, entries);
  const levels = await lockLevels(tx, entries);
  const branches = await branchCodes(tx, entries);
  const returnedBefore = await returnedBeforePurchase(tx, entries);
  const beforeTradeIn = await statusBeforeTradeIn(tx, entries);
  const where = (branchId: string | null) =>
    branchId ? (branches.get(branchId) ?? branchId) : 'no branch';

  // Units received for the first time, made at once in serial order.
  const fresh = await createNewUnits(tx, entries, units);

  const movements: Prisma.StockMovementCreateManyInput[] = [];
  const events: Prisma.SerialEventCreateManyInput[] = [];
  const unitUpdates = new Map<string, Prisma.SerialUnitUpdateInput>();
  const dirty = new Set<string>();
  const touched = new Map<string, Set<string>>();
  const countBefore = new Map<string, number>();
  const costs: Decimal[] = entries.map(() => new Decimal(0));

  const details = (extra: Record<string, Prisma.InputJsonValue | null> = {}) =>
    ({ ...source.details, ...extra }) as Prisma.InputJsonObject;

  const change = (
    branchId: string,
    variantId: string,
    next: LevelState,
    reason: StockReason,
    sourceLineId: string | undefined,
    serialUnitId: string | null,
  ) => {
    const id = key(branchId, variantId);
    const before = levels.get(id)!;
    levels.set(id, next);
    dirty.add(id);
    if (!countBefore.has(id)) countBefore.set(id, before.quantity);
    const set = touched.get(branchId) ?? new Set<string>();
    set.add(variantId);
    touched.set(branchId, set);
    movements.push({
      branchId,
      variantId,
      quantity: next.quantity - before.quantity,
      value: next.value.minus(before.value).toFixed(4),
      balance: next.quantity,
      reason,
      sourceType: source.type,
      sourceId: source.id,
      sourceLineId: sourceLineId ?? null,
      serialUnitId,
      createdById: source.userId,
    });
  };

  const sku = (variantId: string) => variants.get(variantId)!.sku;

  /** The unit, checked to be in stock at the branch. */
  const unitInStock = (unitId: string, variantId: string, branchId: string) => {
    const unit = units.byId.get(unitId);
    if (!unit) {
      throw new BadRequestException(`Serial unit ${unitId} not found.`);
    }
    if (unit.variantId !== variantId) {
      throw new BadRequestException(
        `Serial ${unit.serial} is not a unit of ${sku(variantId)}.`,
      );
    }
    if (unit.status !== SerialStatus.IN_STOCK || unit.branchId !== branchId) {
      const state =
        unit.status === SerialStatus.IN_STOCK
          ? `in stock at ${where(unit.branchId)}`
          : STATUS_WORDS[unit.status];
      throw new ConflictException(
        `Serial ${unit.serial} is not in stock at ${where(branchId)}: it is ${state}.`,
      );
    }
    return unit;
  };

  const checkCount = (
    branchId: string,
    variantId: string,
    quantity: number,
  ) => {
    const level = levels.get(key(branchId, variantId))!;
    if (!options.allowNegativeStock && level.quantity < quantity) {
      throw new ConflictException(
        `Only ${Math.max(level.quantity, 0)} of ${sku(variantId)} in stock at ${where(branchId)}; ${quantity} needed.`,
      );
    }
  };

  const order = entries
    .map((entry, index) => ({ entry, index }))
    .sort(
      (a, b) => ORDER[a.entry.kind] - ORDER[b.entry.kind] || a.index - b.index,
    );

  for (const { entry, index } of order) {
    if (entry.kind === 'in') {
      const id = key(entry.branchId, entry.variantId);
      if (!entry.serials?.length) {
        const level = levels.get(id)!;
        const unitCost = entry.unitCost ?? level.avgCost;
        const total = roundCost(unitCost.times(entry.quantity));
        change(
          entry.branchId,
          entry.variantId,
          receiveInto(level, entry.quantity, total),
          entry.reason,
          entry.sourceLineId,
          null,
        );
        costs[index] = total;
        continue;
      }
      for (const serial of entry.serials) {
        const level = levels.get(id)!;
        const isNew = fresh.has(serial);
        const unit = units.bySerial.get(serial)!;
        if (!isNew) {
          // A unit keyed in on the wrong variant, whose purchase was undone,
          // may come in again as the right one.
          const free = unit.status === SerialStatus.GENERATED && !unit.isLabel;
          if (unit.variantId !== entry.variantId && !free) {
            throw new ConflictException(
              `Serial ${serial} is a unit of ${variants.get(unit.variantId)?.sku ?? 'another variant'}, not ${sku(entry.variantId)}.`,
            );
          }
          const allowed = RECEIVABLE[entry.reason] ?? [];
          if (!allowed.includes(unit.status)) {
            const state =
              unit.status === SerialStatus.IN_STOCK
                ? `in stock at ${where(unit.branchId)}`
                : STATUS_WORDS[unit.status];
            throw new ConflictException(
              `Serial ${serial} cannot be received: it is ${state}.`,
            );
          }
        }
        const unitCost = roundCost(
          entry.unitCost ?? unit.unitCost ?? level.avgCost,
        );
        change(
          entry.branchId,
          entry.variantId,
          receiveInto(level, 1, unitCost),
          entry.reason,
          entry.sourceLineId,
          unit.id,
        );
        costs[index] = costs[index].plus(unitCost);
        const previousStatus = isNew ? SerialStatus.GENERATED : unit.status;
        unit.status = SerialStatus.IN_STOCK;
        unit.branchId = entry.branchId;
        unit.unitCost = unitCost;
        unitUpdates.set(unit.id, {
          ...(unit.variantId !== entry.variantId && {
            variant: { connect: { id: entry.variantId } },
          }),
          status: SerialStatus.IN_STOCK,
          branch: { connect: { id: entry.branchId } },
          unitCost: unitCost.toFixed(4),
        });
        unit.variantId = entry.variantId;
        events.push({
          serialUnitId: unit.id,
          type: RECEIPT_EVENT[entry.reason]!,
          toBranchId: entry.branchId,
          sourceType: source.type,
          sourceId: source.id,
          details: details(
            entry.reason === StockReason.TRADE_IN ? { previousStatus } : {},
          ),
          createdById: source.userId,
        });
      }
      continue;
    }

    if (entry.kind === 'out') {
      const id = key(entry.branchId, entry.variantId);
      if (!entry.serialUnitIds?.length) {
        checkCount(entry.branchId, entry.variantId, entry.quantity);
        const issued = issueFrom(
          levels.get(id)!,
          entry.quantity,
          entry.totalCost,
        );
        change(
          entry.branchId,
          entry.variantId,
          issued.level,
          entry.reason,
          entry.sourceLineId,
          null,
        );
        costs[index] = issued.cost;
        continue;
      }
      for (const unitId of entry.serialUnitIds) {
        const unit = unitInStock(unitId, entry.variantId, entry.branchId);
        const issued = issueFrom(levels.get(id)!, 1, unit.unitCost);
        change(
          entry.branchId,
          entry.variantId,
          issued.level,
          entry.reason,
          entry.sourceLineId,
          unit.id,
        );
        costs[index] = costs[index].plus(issued.cost);
        const status = returnedBefore.has(unit.id)
          ? SerialStatus.RETURNED_TO_SUPPLIER
          : (beforeTradeIn.get(unit.id) ?? STATUS_AFTER_ISSUE[entry.reason]!);
        unit.status = status;
        unitUpdates.set(unit.id, {
          ...unitUpdates.get(unit.id),
          status,
          ...(unit.unitCost === null && { unitCost: issued.cost.toFixed(4) }),
        });
        events.push({
          serialUnitId: unit.id,
          type: ISSUE_EVENT[entry.reason]!,
          fromBranchId: entry.branchId,
          sourceType: source.type,
          sourceId: source.id,
          details: details(),
          createdById: source.userId,
        });
      }
      continue;
    }

    // A move: out of one branch and into the other at the same cost.
    const fromId = key(entry.fromBranchId, entry.variantId);
    const toId = key(entry.toBranchId, entry.variantId);
    const move = (
      quantity: number,
      knownCost: Decimal | null,
      unitId: string | null,
    ) => {
      const issued = issueFrom(levels.get(fromId)!, quantity, knownCost);
      change(
        entry.fromBranchId,
        entry.variantId,
        issued.level,
        StockReason.TRANSFER_OUT,
        entry.sourceLineId,
        unitId,
      );
      change(
        entry.toBranchId,
        entry.variantId,
        receiveInto(levels.get(toId)!, quantity, issued.cost),
        StockReason.TRANSFER_IN,
        entry.sourceLineId,
        unitId,
      );
      costs[index] = costs[index].plus(issued.cost);
      return issued.cost;
    };
    if (!entry.serialUnitIds?.length) {
      checkCount(entry.fromBranchId, entry.variantId, entry.quantity);
      move(entry.quantity, null, null);
      continue;
    }
    for (const unitId of entry.serialUnitIds) {
      const unit = unitInStock(unitId, entry.variantId, entry.fromBranchId);
      const cost = move(1, unit.unitCost, unit.id);
      unit.branchId = entry.toBranchId;
      unitUpdates.set(unit.id, {
        ...unitUpdates.get(unit.id),
        branch: { connect: { id: entry.toBranchId } },
        ...(unit.unitCost === null && { unitCost: cost.toFixed(4) }),
      });
      events.push({
        serialUnitId: unit.id,
        type: SerialEventType.TRANSFERRED,
        fromBranchId: entry.fromBranchId,
        toBranchId: entry.toBranchId,
        sourceType: source.type,
        sourceId: source.id,
        details: details(),
        createdById: source.userId,
      });
    }
  }

  await checkDevices(tx, entries);
  if (!options.allowNegativeStock) {
    await checkReserved(
      tx,
      entries,
      levels,
      (branchId, variantId, reserved) => {
        throw new ConflictException(
          `${reserved} of ${sku(variantId)} at ${where(branchId)} are set aside for online orders; not enough is left.`,
        );
      },
    );
  }

  for (const [unitId, data] of unitUpdates) {
    await tx.serialUnit.update({ where: { id: unitId }, data });
  }
  // Really sold now, so a return lists a used device again.
  const sold = [...unitUpdates]
    .filter(([, data]) => data.status === SerialStatus.SOLD)
    .map(([unitId]) => unitId);
  if (sold.length > 0) {
    await tx.preOwned.updateMany({
      where: { serialUnitId: { in: sold }, soldByHand: true },
      data: { soldByHand: false },
    });
  }
  for (const id of [...dirty].sort()) {
    const [branchId, variantId] = id.split('|');
    const level = levels.get(id)!;
    await tx.stockLevel.update({
      where: { branchId_variantId: { branchId, variantId } },
      data: {
        quantity: level.quantity,
        value: level.value.toFixed(4),
        avgCost: level.avgCost.toFixed(4),
      },
    });
  }
  if (movements.length) await tx.stockMovement.createMany({ data: movements });
  if (events.length) await tx.serialEvent.createMany({ data: events });
  const counts = [...countBefore].map(([id, before]) => {
    const [branchId, variantId] = id.split('|');
    return { branchId, variantId, before, after: levels.get(id)!.quantity };
  });
  return { costs, touched, counts };
}

/** What people choose to send away; losses and undone documents are facts. */
const CHOSEN = new Set<StockReason>([
  StockReason.SALE,
  StockReason.PURCHASE_RETURN,
]);

const isChosen = (entry: StockEntry) =>
  entry.kind === 'move' || (entry.kind === 'out' && CHOSEN.has(entry.reason));

/** A used device set aside for an online order is that very unit. */
async function checkDevices(
  tx: Tx,
  entries: readonly StockEntry[],
): Promise<void> {
  const serialUnitId = {
    in: entries
      .filter(isChosen)
      .flatMap((e) => (e.kind === 'in' ? [] : (e.serialUnitIds ?? []))),
  };
  if (serialUnitId.in.length === 0) return;
  const taken = await tx.orderItem.findFirst({
    where: {
      preOwned: { serialUnitId },
      order: { deletedAt: null, branchId: { not: null } },
    },
    select: {
      order: { select: { number: true } },
      preOwned: { select: { serialUnit: { select: { serial: true } } } },
    },
  });
  if (taken) {
    throw new ConflictException(
      `Serial ${taken.preOwned!.serialUnit.serial} is set aside for ${taken.order.number}.`,
    );
  }
}

/**
 * Units set aside for online orders stay. The levels are locked, and
 * reservations are made under the same lock.
 */
async function checkReserved(
  tx: Tx,
  entries: readonly StockEntry[],
  levels: Map<string, LevelState>,
  refuse: (branchId: string, variantId: string, reserved: number) => never,
): Promise<void> {
  const leaving = entries.flatMap((e) =>
    e.kind === 'move'
      ? [{ branchId: e.fromBranchId, variantId: e.variantId }]
      : e.kind === 'out' && CHOSEN.has(e.reason)
        ? [{ branchId: e.branchId, variantId: e.variantId }]
        : [],
  );
  if (leaving.length === 0) return;
  const rows = await tx.stockReservation.groupBy({
    by: ['branchId', 'variantId'],
    where: {
      branchId: { in: [...new Set(leaving.map((l) => l.branchId))] },
      variantId: { in: [...new Set(leaving.map((l) => l.variantId))] },
    },
    _sum: { quantity: true },
  });
  const reserved = new Map(
    rows.map((r) => [key(r.branchId, r.variantId), r._sum.quantity ?? 0]),
  );
  for (const { branchId, variantId } of leaving) {
    const id = key(branchId, variantId);
    const count = reserved.get(id) ?? 0;
    if (count > 0 && levels.get(id)!.quantity < count) {
      refuse(branchId, variantId, count);
    }
  }
}

async function loadVariants(
  tx: Tx,
  entries: readonly StockEntry[],
): Promise<Map<string, VariantRow>> {
  const ids = [...new Set(entries.map((e) => e.variantId))];
  const rows = await tx.productVariant.findMany({
    where: { id: { in: ids } },
    select: { id: true, sku: true, product: { select: { tracking: true } } },
  });
  const map = new Map(
    rows.map((row) => [
      row.id,
      { id: row.id, sku: row.sku, tracking: row.product.tracking },
    ]),
  );
  const missing = ids.find((id) => !map.has(id));
  if (missing) throw new BadRequestException(`Variant ${missing} not found.`);
  return map;
}

/** Shapes the database cannot check: counts, reasons, serials. */
function checkEntries(
  entries: readonly StockEntry[],
  variants: Map<string, VariantRow>,
): void {
  const seenUnits = new Set<string>();
  const seenSerials = new Set<string>();
  for (const entry of entries) {
    const variant = variants.get(entry.variantId)!;
    if (!Number.isInteger(entry.quantity) || entry.quantity <= 0) {
      throw new BadRequestException(
        `${variant.sku}: a quantity is a whole number above 0.`,
      );
    }
    if (entry.kind === 'in') {
      if (
        !IN_REASONS.has(entry.reason) ||
        entry.reason === StockReason.TRANSFER_IN
      ) {
        throw new BadRequestException(
          `${entry.reason} does not bring stock in.`,
        );
      }
      if (entry.unitCost?.isNegative()) {
        throw new BadRequestException(
          `${variant.sku}: a cost is never below 0.`,
        );
      }
    } else if (entry.kind === 'out') {
      if (
        !OUT_REASONS.has(entry.reason) ||
        entry.reason === StockReason.TRANSFER_OUT
      ) {
        throw new BadRequestException(
          `${entry.reason} does not take stock out.`,
        );
      }
    } else if (entry.fromBranchId === entry.toBranchId) {
      throw new BadRequestException(
        'Stock cannot move to the branch it is in.',
      );
    }
    const serials = entry.kind === 'in' ? entry.serials : entry.serialUnitIds;
    if (variant.tracking === TrackingMode.SERIAL) {
      if (serials?.length !== entry.quantity) {
        throw new BadRequestException(
          `${variant.sku} is tracked by serial number: give one serial per unit.`,
        );
      }
    } else if (serials?.length) {
      throw new BadRequestException(
        `${variant.sku} is not tracked by serial number.`,
      );
    }
    for (const value of serials ?? []) {
      const seen = entry.kind === 'in' ? seenSerials : seenUnits;
      if (seen.has(value)) {
        throw new BadRequestException(`Serial ${value} is listed twice.`);
      }
      seen.add(value);
    }
  }
}

/** Locks every unit named, in serial order, and reads it fresh. */
async function lockUnits(
  tx: Tx,
  entries: readonly StockEntry[],
): Promise<{ byId: Map<string, UnitRow>; bySerial: Map<string, UnitRow> }> {
  const ids: string[] = [];
  const serials: string[] = [];
  for (const entry of entries) {
    if (entry.kind === 'in') serials.push(...(entry.serials ?? []));
    else ids.push(...(entry.serialUnitIds ?? []));
  }
  const byId = new Map<string, UnitRow>();
  const bySerial = new Map<string, UnitRow>();
  if (ids.length === 0 && serials.length === 0) return { byId, bySerial };
  await tx.$queryRaw`
    SELECT "id" FROM "serial_units"
    WHERE "id" = ANY(${ids}::text[]) OR "serial" = ANY(${serials}::text[])
    ORDER BY "serial"
    FOR UPDATE`;
  const rows = await tx.serialUnit.findMany({
    where: { OR: [{ id: { in: ids } }, { serial: { in: serials } }] },
    select: {
      id: true,
      serial: true,
      variantId: true,
      branchId: true,
      status: true,
      unitCost: true,
      generatedById: true,
    },
  });
  for (const { generatedById, ...row } of rows) {
    const unit: UnitRow = {
      ...row,
      isLabel: generatedById !== null,
      unitCost: row.unitCost === null ? null : toDecimal(row.unitCost),
    };
    byId.set(unit.id, unit);
    bySerial.set(unit.serial, unit);
  }
  return { byId, bySerial };
}

/**
 * Of the units whose purchase is being undone, those that had been returned
 * to the supplier before it (bought, sent back, bought again).
 */
async function returnedBeforePurchase(
  tx: Tx,
  entries: readonly StockEntry[],
): Promise<Set<string>> {
  const ids = entries.flatMap((e) =>
    e.kind === 'out' && e.reason === StockReason.PURCHASE_UNDONE
      ? [...(e.serialUnitIds ?? [])]
      : [],
  );
  if (ids.length === 0) return new Set();
  const events = await tx.serialEvent.groupBy({
    by: ['serialUnitId', 'type'],
    where: {
      serialUnitId: { in: ids },
      type: {
        in: [
          SerialEventType.PURCHASE_RETURNED,
          SerialEventType.PURCHASE_RETURN_UNDONE,
        ],
      },
    },
    _count: true,
  });
  const standing = new Map<string, number>();
  for (const e of events) {
    const sign = e.type === SerialEventType.PURCHASE_RETURNED ? 1 : -1;
    standing.set(
      e.serialUnitId,
      (standing.get(e.serialUnitId) ?? 0) + sign * e._count,
    );
  }
  return new Set(ids.filter((id) => (standing.get(id) ?? 0) > 0));
}

/** What units whose trade-in is being undone were before it. */
async function statusBeforeTradeIn(
  tx: Tx,
  entries: readonly StockEntry[],
): Promise<Map<string, SerialStatus>> {
  const ids = entries.flatMap((e) =>
    e.kind === 'out' && e.reason === StockReason.TRADE_IN_UNDONE
      ? [...(e.serialUnitIds ?? [])]
      : [],
  );
  if (ids.length === 0) return new Map();
  const events = await tx.serialEvent.findMany({
    where: { serialUnitId: { in: ids }, type: SerialEventType.TRADED_IN },
    orderBy: { seq: 'asc' },
    select: { serialUnitId: true, details: true },
  });
  // The last one per unit stands.
  return new Map(
    events.map((e) => [
      e.serialUnitId,
      (e.details as { previousStatus: SerialStatus }).previousStatus,
    ]),
  );
}

/**
 * Locks what several postings in one transaction will touch, in the order
 * `postStock` uses, so two such documents never wait on each other.
 */
export async function lockStock(
  tx: Tx,
  branchId: string,
  lines: readonly { variantId: string; serial: string | null }[],
): Promise<void> {
  await lockStockIn(
    tx,
    lines.map(({ variantId, serial }) => ({ branchId, variantId, serial })),
  );
}

/** The same for lines in several branches. */
export async function lockStockIn(
  tx: Tx,
  lines: readonly {
    branchId: string;
    variantId: string;
    serial: string | null;
  }[],
): Promise<void> {
  if (lines.length === 0) return;
  const serials = lines.flatMap((l) => l.serial ?? []);
  if (serials.length > 0) {
    await tx.$queryRaw`
      SELECT "id" FROM "serial_units" WHERE "serial" = ANY(${serials}::text[])
      ORDER BY "serial" FOR UPDATE`;
  }
  await lockLevels(
    tx,
    lines.map(({ branchId, variantId }) => ({
      kind: 'out',
      branchId,
      variantId,
    })),
  );
}

/** Makes the level rows that are missing, then locks them all in order. */
async function lockLevels(
  tx: Tx,
  entries: readonly (
    Pick<StockIn | StockOut, 'kind' | 'branchId' | 'variantId'> | StockMove
  )[],
): Promise<Map<string, LevelState>> {
  const keys = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === 'move') {
      keys.add(key(entry.fromBranchId, entry.variantId));
      keys.add(key(entry.toBranchId, entry.variantId));
    } else {
      keys.add(key(entry.branchId, entry.variantId));
    }
  }
  const sorted = [...keys].sort();
  const branchIds = sorted.map((k) => k.split('|')[0]);
  const variantIds = sorted.map((k) => k.split('|')[1]);
  await tx.$executeRaw`
    INSERT INTO "stock_levels" ("branchId", "variantId", "updatedAt")
    SELECT b, v, now() FROM UNNEST(${branchIds}::text[], ${variantIds}::text[]) AS t(b, v)
    ON CONFLICT DO NOTHING`;
  const rows = await tx.$queryRaw<
    {
      branchId: string;
      variantId: string;
      quantity: number;
      value: string;
      avgCost: string;
    }[]
  >`
    SELECT "branchId", "variantId", "quantity", "value"::text AS "value", "avgCost"::text AS "avgCost"
    FROM "stock_levels"
    WHERE ("branchId", "variantId") IN (
      SELECT b, v FROM UNNEST(${branchIds}::text[], ${variantIds}::text[]) AS t(b, v)
    )
    ORDER BY "branchId", "variantId"
    FOR UPDATE`;
  return new Map(
    rows.map((row) => [
      key(row.branchId, row.variantId),
      {
        quantity: Number(row.quantity),
        value: new Decimal(row.value),
        avgCost: new Decimal(row.avgCost),
      },
    ]),
  );
}

async function branchCodes(
  tx: Tx,
  entries: readonly StockEntry[],
): Promise<Map<string, string>> {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === 'move') {
      ids.add(entry.fromBranchId);
      ids.add(entry.toBranchId);
    } else {
      ids.add(entry.branchId);
    }
  }
  const rows = await tx.branch.findMany({
    where: { id: { in: [...ids] } },
    select: { id: true, code: true },
  });
  return new Map(rows.map((row) => [row.id, row.code]));
}

/**
 * Creates the units received for the first time (status IN_STOCK; the
 * posting sets their cost), in serial order, and adds them to `units`.
 * Returns their serials.
 */
async function createNewUnits(
  tx: Tx,
  entries: readonly StockEntry[],
  units: { byId: Map<string, UnitRow>; bySerial: Map<string, UnitRow> },
): Promise<Set<string>> {
  const fresh: { serial: string; variantId: string; branchId: string }[] = [];
  for (const entry of entries) {
    if (entry.kind !== 'in') continue;
    for (const serial of entry.serials ?? []) {
      if (units.bySerial.has(serial)) continue;
      if (!NEW_UNIT_REASONS.has(entry.reason)) {
        throw new ConflictException(
          `Serial ${serial} is not known, so it cannot come back as a ${entry.reason === StockReason.SALE_RETURN ? 'sale return' : 'receipt'}.`,
        );
      }
      fresh.push({
        serial,
        variantId: entry.variantId,
        branchId: entry.branchId,
      });
    }
  }
  if (fresh.length === 0) return new Set();
  fresh.sort((a, b) =>
    a.serial < b.serial ? -1 : a.serial > b.serial ? 1 : 0,
  );
  try {
    const created = await tx.serialUnit.createManyAndReturn({
      data: fresh.map((unit) => ({ ...unit, status: SerialStatus.IN_STOCK })),
      select: { id: true, serial: true, variantId: true, branchId: true },
    });
    for (const row of created) {
      const unit: UnitRow = {
        ...row,
        status: SerialStatus.IN_STOCK,
        unitCost: null,
        isLabel: false,
      };
      units.byId.set(unit.id, unit);
      units.bySerial.set(unit.serial, unit);
    }
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new ConflictException(
        'A serial number on this document was just recorded by another one; check the serial numbers and try again.',
      );
    }
    throw err;
  }
  return new Set(fresh.map((unit) => unit.serial));
}
