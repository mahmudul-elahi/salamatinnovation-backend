import { BadRequestException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { describe, expect, it, vi } from 'vitest';
import {
  postStock,
  type StockEntry,
} from '../../../../../src/modules/inventory/ledger/ledger.js';

const PHONE = '11111111-1111-4111-8111-111111111111';
const CHARGER = '22222222-2222-4222-8222-222222222222';
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** A transaction that knows the two variants and fails if anything is locked. */
function fakeTx() {
  const locked = vi.fn(() => {
    throw new Error('should not reach the locks');
  });
  return {
    tx: {
      productVariant: {
        findMany: vi.fn(async () => [
          { id: PHONE, sku: 'PHONE-1', product: { tracking: 'SERIAL' } },
          { id: CHARGER, sku: 'CHG-1', product: { tracking: 'NONE' } },
        ]),
      },
      $queryRaw: locked,
      $executeRaw: locked,
    } as unknown as Prisma.TransactionClient,
    locked,
  };
}

const source = { type: 'TEST', id: 'doc', userId: null };

async function refused(entries: StockEntry[], message: RegExp) {
  const { tx, locked } = fakeTx();
  const error = await postStock(tx, source, entries, {
    allowNegativeStock: false,
  }).catch((err: unknown) => err);
  expect(error).toBeInstanceOf(BadRequestException);
  expect((error as Error).message).toMatch(message);
  expect(locked).not.toHaveBeenCalled();
}

describe('postStock checks entries before locking anything', () => {
  it('needs one serial per unit of a serial product', () =>
    refused(
      [
        {
          kind: 'in',
          branchId: A,
          variantId: PHONE,
          reason: 'PURCHASE',
          quantity: 2,
          unitCost: new Decimal(10),
          serials: ['SN1'],
        },
      ],
      /PHONE-1 is tracked by serial number/,
    ));

  it('refuses serials for a product counted by quantity', () =>
    refused(
      [
        {
          kind: 'out',
          branchId: A,
          variantId: CHARGER,
          reason: 'DAMAGE',
          quantity: 1,
          serialUnitIds: [B],
        },
      ],
      /CHG-1 is not tracked by serial number/,
    ));

  it('refuses a serial listed twice', () =>
    refused(
      [
        {
          kind: 'in',
          branchId: A,
          variantId: PHONE,
          reason: 'OPENING',
          quantity: 1,
          unitCost: null,
          serials: ['SN1'],
        },
        {
          kind: 'in',
          branchId: B,
          variantId: PHONE,
          reason: 'OPENING',
          quantity: 1,
          unitCost: null,
          serials: ['SN1'],
        },
      ],
      /SN1 is listed twice/,
    ));

  it('refuses a move to the branch the stock is in', () =>
    refused(
      [
        {
          kind: 'move',
          fromBranchId: A,
          toBranchId: A,
          variantId: CHARGER,
          quantity: 1,
        },
      ],
      /cannot move to the branch it is in/,
    ));

  it('refuses reasons that go the other way, and transfers outside a move', async () => {
    await refused(
      [
        {
          kind: 'in',
          branchId: A,
          variantId: CHARGER,
          reason: 'SALE',
          quantity: 1,
          unitCost: null,
        },
      ],
      /SALE does not bring stock in/,
    );
    await refused(
      [
        {
          kind: 'out',
          branchId: A,
          variantId: CHARGER,
          reason: 'TRANSFER_OUT',
          quantity: 1,
        },
      ],
      /TRANSFER_OUT does not take stock out/,
    );
  });

  it('refuses counts that are not whole numbers above 0, and negative costs', async () => {
    await refused(
      [
        {
          kind: 'out',
          branchId: A,
          variantId: CHARGER,
          reason: 'LOSS',
          quantity: 0,
        },
      ],
      /whole number above 0/,
    );
    await refused(
      [
        {
          kind: 'in',
          branchId: A,
          variantId: CHARGER,
          reason: 'FOUND',
          quantity: 1,
          unitCost: new Decimal(-1),
        },
      ],
      /never below 0/,
    );
  });

  it('refuses an unknown variant', async () => {
    const { tx } = fakeTx();
    await expect(
      postStock(
        tx,
        source,
        [
          {
            kind: 'out',
            branchId: A,
            variantId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
            reason: 'LOSS',
            quantity: 1,
          },
        ],
        { allowNegativeStock: false },
      ),
    ).rejects.toThrow(/not found/);
  });
});
