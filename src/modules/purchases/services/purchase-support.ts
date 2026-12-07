import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FilePurpose, Prisma, TrackingMode } from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  branchRefSelect,
  contactRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { lockContact } from '../../accounting/services/contact-accounts.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { fileLinkSelect, FilesService } from '../../files/files.service.js';
import { stockVariantSelect } from '../../inventory/dto/common.dto.js';
import { StockSupport } from '../../inventory/services/stock-support.js';
import { usableIn } from '../../payment-methods/payment-methods.service.js';
import {
  type BillDto,
  type ChargesDto,
  MAX_LINES,
  type PurchaseLineInputDto,
  type PurchaseTransactionDto,
  type PurchaseTransactionQueryDto,
} from '../dto/purchase.dto.js';
import type { Charges } from '../purchase-math.js';

type Tx = Prisma.TransactionClient;

/** Documents of hundreds of units take longer than Prisma's 5 seconds. */
export const TRANSACTION = { timeout: 60_000, maxWait: 10_000 } as const;

export const decimal = (value: { toString(): string }) =>
  new Decimal(value.toString());

/** Relations purchases and returns both load. */
export const documentInclude = {
  branch: { select: branchRefSelect },
  supplier: { select: contactRefSelect },
  bill: { select: fileLinkSelect },
  journalEntry: { select: { id: true, number: true } },
  createdBy: { select: userRefSelect },
} as const;

export const itemInclude = {
  variant: { select: stockVariantSelect },
  serialUnit: { select: { id: true, serial: true, status: true } },
} as const;

/** One unit or quantity to buy, checked. */
export interface WantedLine {
  variantId: string;
  serial: string | null;
  quantity: number;
  unitPrice: Decimal;
  note: string | null;
}

interface DocumentAmounts {
  date: Date;
  subTotal: Prisma.Decimal;
  discountType: ChargesDto['discountType'];
  discountValue: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  taxAmount: Prisma.Decimal;
  shippingCost: Prisma.Decimal;
  grandTotal: Prisma.Decimal;
  items: { quantity: number }[];
}

/** The amounts of a purchase or return as the API and audit log show them. */
export function amountsOf(row: DocumentAmounts, paid: Prisma.Decimal) {
  return {
    date: toCalendarDate(row.date),
    totalQuantity: row.items.reduce((n, i) => n + i.quantity, 0),
    subTotal: moneyText(row.subTotal)!,
    discountType: row.discountType ?? null,
    discountValue: moneyText(row.discountValue)!,
    discountAmount: moneyText(row.discountAmount)!,
    taxAmount: moneyText(row.taxAmount)!,
    shippingCost: moneyText(row.shippingCost)!,
    grandTotal: moneyText(row.grandTotal)!,
    paidAmount: moneyText(paid)!,
    dueAmount: moneyText(row.grandTotal.minus(paid))!,
  };
}

/** What purchases and returns share. */
@Injectable()
export class PurchaseSupport {
  private readonly logger = new Logger(PurchaseSupport.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockSupport,
    private readonly files: FilesService,
    private readonly accounting: AccountingSupport,
  ) {}

  static charges(dto: Partial<ChargesDto>): Charges {
    return {
      discountType: dto.discountType ?? null,
      discountValue: new Decimal(
        dto.discountType ? (dto.discountValue ?? 0) : 0,
      ),
      taxAmount: new Decimal(dto.taxAmount ?? 0),
      shippingCost: new Decimal(dto.shippingCost ?? 0),
    };
  }

  /** The lines as units and quantities: one per serial number. */
  async lines(items: PurchaseLineInputDto[]): Promise<WantedLine[]> {
    const variants = await this.stock.variants(
      items.map((item, i) => ({
        variantId: item.variantId,
        label: `items[${i}]`,
      })),
    );
    const seen = new Set<string>();
    const lines = items.flatMap((item, i): WantedLine[] => {
      const label = `items[${i}]`;
      const variant = variants.get(item.variantId)!;
      const base = {
        variantId: item.variantId,
        unitPrice: new Decimal(item.unitPrice),
        note: item.note ?? null,
      };
      if (variant.tracking !== TrackingMode.SERIAL) {
        if (item.serials?.length) {
          throw new BadRequestException(
            `${label}: ${variant.sku} is not tracked by serial number; send quantity.`,
          );
        }
        if (!item.quantity) {
          throw new BadRequestException(`${label}: send quantity.`);
        }
        return [{ ...base, serial: null, quantity: item.quantity }];
      }
      if (
        !item.serials?.length ||
        (item.quantity !== undefined && item.quantity !== item.serials.length)
      ) {
        throw new BadRequestException(
          `${label}: ${variant.sku} is tracked by serial number: give one serial per unit.`,
        );
      }
      return item.serials.map((value) => {
        const serial = this.stock.serial(value, label);
        if (seen.has(serial)) {
          throw new BadRequestException(
            `${label}: serial ${serial} is listed twice.`,
          );
        }
        seen.add(serial);
        return { ...base, serial, quantity: 1 };
      });
    });
    if (lines.length > MAX_LINES) {
      throw new BadRequestException(
        `At most ${MAX_LINES} units and lines on one purchase.`,
      );
    }
    return lines;
  }

  /** An active payment method usable in the branch. */
  async method(id: string, branchId: string) {
    const method = await this.prisma.paymentMethod.findFirst({
      where: { id, isActive: true, ...usableIn(branchId) },
      select: { id: true, name: true, directorId: true },
    });
    if (!method) {
      throw new BadRequestException(
        'The payment method is not active or not used in this branch.',
      );
    }
    return method;
  }

  /** The contact's locks in these branches, always in one order. */
  async lockContacts(
    tx: Tx,
    contactIds: (string | null)[],
    branchIds: string[],
  ): Promise<void> {
    const pairs = new Map<string, [string, string]>();
    for (const contactId of contactIds) {
      if (!contactId) continue;
      for (const branchId of branchIds) {
        pairs.set(`${contactId}:${branchId}`, [contactId, branchId]);
      }
    }
    for (const key of [...pairs.keys()].sort((a, b) => a.localeCompare(b))) {
      await lockContact(tx, ...pairs.get(key)!);
    }
  }

  async bill(
    file: Prisma.FileGetPayload<{ select: typeof fileLinkSelect }> | null,
  ): Promise<BillDto | null> {
    if (!file) return null;
    return {
      fileName: file.originalName,
      mimeType: file.mimeType,
      url: await this.files.url(file),
    };
  }

  /**
   * Stores a bill and saves it with `save`, then drops the one it replaced;
   * if saving fails, the new file is dropped.
   */
  async replaceBill(
    userId: string,
    file: FileToUpload,
    previousId: string | null,
    save: (fileId: string, name: string) => Promise<void>,
  ): Promise<void> {
    const stored = await this.files.store({
      buffer: file.buffer,
      originalName: file.originalname,
      latin1Name: true,
      purpose: FilePurpose.PURCHASE_BILL,
      uploadedById: userId,
    });
    try {
      await save(stored.id, stored.originalName);
    } catch (err) {
      await this.discard(stored.id);
      throw err;
    }
    if (previousId) await this.discard(previousId);
  }

  /** Best effort: the nightly cleanup takes what is left. */
  async discard(fileId: string): Promise<void> {
    try {
      await this.files.remove([fileId]);
    } catch (err) {
      this.logger.warn(
        `[PURCHASES] Could not delete file ${fileId}: ${(err as Error).message}`,
      );
    }
  }

  /**
   * A page of money paid or received for documents (Laravel
   * purchase-transactions, purchase-return-transactions). `moves` gives
   * documentId, date, amount, paymentMethodId and createdAt; `documents`
   * gives id, number, branchId, supplierId, total and paid.
   */
  async transactions(
    scope: BranchScope,
    query: PurchaseTransactionQueryDto,
    moves: Prisma.Sql,
    documents: Prisma.Sql,
  ): Promise<PaginatedResult<PurchaseTransactionDto>> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    const branches = this.accounting.branches(scope, query.branchId);
    const order = Prisma.raw(query.sortOrder === 'asc' ? 'ASC' : 'DESC');
    const source = Prisma.sql`
      FROM (${moves}) t
      JOIN (${documents}) d ON d.id = t."documentId"
      LEFT JOIN contacts c ON c.id = d."supplierId"
      LEFT JOIN payment_methods pm ON pm.id = t."paymentMethodId"
      WHERE ${AccountingSupport.sql(branches, 'd')}
        ${from ? Prisma.sql`AND t.date >= ${from}` : Prisma.empty}
        ${to ? Prisma.sql`AND t.date <= ${to}` : Prisma.empty}
        ${query.supplierId ? Prisma.sql`AND d."supplierId" = ${query.supplierId}` : Prisma.empty}
        ${query.paymentMethodId ? Prisma.sql`AND t."paymentMethodId" = ${query.paymentMethodId}` : Prisma.empty}
        ${like ? Prisma.sql`AND (d.number ILIKE ${like} OR c.name ILIKE ${like})` : Prisma.empty}`;
    const [rows, [{ count }]] = await Promise.all([
      this.prisma.$queryRaw<
        {
          documentId: string;
          number: string;
          supplier: string | null;
          total: string;
          due: string;
          date: Date;
          amount: string;
          method: string | null;
        }[]
      >`
        SELECT t."documentId", d.number, c.name AS supplier, d.total::text AS total,
               (d.total - d.paid)::text AS due, t.date, t.amount::text AS amount,
               pm.name AS method
        ${source}
        ORDER BY t.date ${order}, t."createdAt" ${order}, t."documentId"
        LIMIT ${query.limit} OFFSET ${query.skip}`,
      this.prisma.$queryRaw<
        { count: number }[]
      >`SELECT COUNT(*)::int AS count ${source}`,
    ]);
    return createPaginatedResult(
      rows.map((r) => ({
        documentId: r.documentId,
        documentNumber: r.number,
        supplier: r.supplier,
        total: moneyText(r.total)!,
        dueAmount: moneyText(r.due)!,
        date: toCalendarDate(r.date),
        amount: moneyText(r.amount)!,
        paymentMethod: r.method,
      })),
      count,
      query.page,
      query.limit,
    );
  }
}
