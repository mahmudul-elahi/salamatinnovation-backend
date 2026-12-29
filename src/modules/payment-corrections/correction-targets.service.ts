import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  MoneyEntryKind,
  PaymentDirection,
  PaymentStatus,
  type Prisma,
  PurchaseKind,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  type MoneyCorrection,
  type PaymentRow,
  PaymentsService,
} from '../accounting/services/payments.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import {
  type MoneyEntryRow,
  MoneyEntriesService,
} from '../finance/services/money-entries.service.js';
import { PurchaseReturnsService } from '../purchases/services/purchase-returns.service.js';
import { PurchasesService } from '../purchases/services/purchases.service.js';
import { SaleReturnsService } from '../sales/services/sale-returns.service.js';

type Tx = Prisma.TransactionClient;

/** Money that moved, or should have, and how to put it right. */
export interface CorrectionTarget {
  branchId: string;
  direction: PaymentDirection;
  document: { type: string; id: string; number: string };
  /** The day it moved; of a document nothing was paid for, its own day. */
  date: Date;
  /** The payment or refund; null when paid as recorded, or not at all. */
  paymentId: string | null;
  paymentMethodId: string | null;
  /** The document's paid amount, or the payment's own. */
  paid: Decimal;
  /** The part of `paid` that is not this money: returned goods, advances. */
  other: Decimal;
  /** Books it; returns the payment (/payments) that now stands, if any. */
  correct(
    tx: Tx,
    user: AuthenticatedUser,
    to: MoneyCorrection,
  ): Promise<string | null>;
  /** The payment (/payments) that gets voided. */
  voids: PaymentRow | null;
}

const ZERO = new Decimal(0);
const decimal = (value: { toString(): string }) =>
  new Decimal(value.toString());
const { IN, OUT } = PaymentDirection;

/**
 * Finds what a correction is about. The id is of a payment or refund, or of
 * a document (a sale, purchase, return or expense), as the daily closing
 * lists them; a document must then have one payment at most, or it would
 * not be clear which one was wrong.
 */
@Injectable()
export class CorrectionTargets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly entries: MoneyEntriesService,
    private readonly purchases: PurchasesService,
    private readonly saleReturns: SaleReturnsService,
    private readonly purchaseReturns: PurchaseReturnsService,
  ) {}

  async find(scope: BranchScope, id: string): Promise<CorrectionTarget> {
    const target =
      (await this.payment(id)) ??
      (await this.expensePayment(id)) ??
      (await this.saleRefund(id)) ??
      (await this.purchaseRefund(id)) ??
      (await this.sale(id)) ??
      (await this.purchase(id)) ??
      (await this.saleReturn(id)) ??
      (await this.purchaseReturn(id)) ??
      (await this.expense(id));
    if (!target || !scope.canAccess(target.branchId)) {
      throw new NotFoundException('Payment or document not found.');
    }
    return target;
  }

  // ------------------------------------------------------------ by payment

  private async payment(id: string): Promise<CorrectionTarget | null> {
    const row = await this.payments.row(id);
    if (!row) return null;
    assertPosted(row.status);
    const [only, ...more] = row.allocations;
    return this.ofPayment(
      row,
      only && more.length === 0
        ? {
            type: only.documentType,
            id: only.documentId,
            number: only.documentNumber,
          }
        : { type: 'PAYMENT', id: row.id, number: row.number },
      decimal(row.amount),
    );
  }

  private ofPayment(
    row: PaymentRow,
    document: CorrectionTarget['document'],
    paid: Decimal,
  ): CorrectionTarget {
    return {
      branchId: row.branchId,
      direction: row.direction,
      document,
      date: row.date,
      paymentId: row.id,
      paymentMethodId: row.paymentMethodId,
      paid,
      other: paid.minus(row.amount.toString()),
      correct: (tx, user, to) => this.payments.correctIn(tx, user, row, to),
      voids: row,
    };
  }

  private async expensePayment(id: string): Promise<CorrectionTarget | null> {
    const payment = await this.prisma.moneyEntryPayment.findUnique({
      where: { id },
      include: { moneyEntry: { select: { kind: true } } },
    });
    if (!payment) return null;
    assertPosted(payment.status);
    const row = await this.entries.row(
      payment.moneyEntry.kind,
      payment.moneyEntryId,
    );
    return row && this.ofExpense(row, payment, decimal(payment.amount));
  }

  private async saleRefund(id: string): Promise<CorrectionTarget | null> {
    const refund = await this.prisma.saleReturnSettlement.findUnique({
      where: { id },
    });
    if (!refund) return null;
    assertRefund(refund);
    return this.ofSaleReturn(refund.returnId, refund, decimal(refund.amount));
  }

  private async purchaseRefund(id: string): Promise<CorrectionTarget | null> {
    const refund = await this.prisma.purchaseReturnSettlement.findUnique({
      where: { id },
    });
    if (!refund) return null;
    assertRefund(refund);
    return this.ofPurchaseReturn(
      refund.returnId,
      refund,
      decimal(refund.amount),
    );
  }

  // ----------------------------------------------------------- by document

  private async sale(id: string): Promise<CorrectionTarget | null> {
    const row = await this.prisma.sale.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        number: true,
        branchId: true,
        date: true,
        grandTotal: true,
        paidAmount: true,
        customer: { select: { id: true, name: true } },
        exchanges: { where: { deletedAt: null }, select: { id: true } },
      },
    });
    if (!row) return null;
    const document = { type: 'SALE', id: row.id, number: row.number };
    // A trade-in worth more than the sale: we paid the customer for it.
    const payout = row.grandTotal.isNegative();
    return this.ofSettled(
      document,
      payout ? { type: 'PURCHASE', id: row.exchanges[0]!.id } : document,
      {
        direction: payout ? OUT : IN,
        branchId: row.branchId,
        date: row.date,
        contact: row.customer,
        paid: decimal(row.paidAmount),
      },
    );
  }

  private async purchase(id: string): Promise<CorrectionTarget | null> {
    const row = await this.purchases.row(id);
    if (!row) return null;
    const document = { type: 'PURCHASE', id: row.id, number: row.number };
    if (row.kind === PurchaseKind.UNRECORDED) {
      return {
        branchId: row.branchId,
        direction: OUT,
        document,
        date: row.date,
        paymentId: null,
        paymentMethodId: row.paymentMethodId,
        paid: decimal(row.paidAmount),
        other: ZERO,
        correct: async (tx, user, to) => {
          await this.purchases.correctIn(tx, user, row, to);
          return null;
        },
        voids: null,
      };
    }
    if (row.kind === PurchaseKind.EXCHANGE) {
      throw new ConflictException(
        `${row.number} is a trade-in: correct the sale it was part of.`,
      );
    }
    return this.ofSettled(document, document, {
      direction: OUT,
      branchId: row.branchId,
      date: row.date,
      contact: row.supplier!,
      paid: decimal(row.paidAmount),
    });
  }

  private async saleReturn(id: string): Promise<CorrectionTarget | null> {
    const row = await this.prisma.saleReturn.findFirst({
      where: { id, deletedAt: null },
      select: { number: true, settledAmount: true },
    });
    if (!row) return null;
    const refunds = await this.prisma.saleReturnSettlement.findMany({
      where: refundsOf(id),
    });
    assertOne(row.number, refunds.length);
    return this.ofSaleReturn(id, refunds[0], decimal(row.settledAmount));
  }

  private async purchaseReturn(id: string): Promise<CorrectionTarget | null> {
    const row = await this.prisma.purchaseReturn.findFirst({
      where: { id, deletedAt: null },
      select: { number: true, settledAmount: true },
    });
    if (!row) return null;
    const refunds = await this.prisma.purchaseReturnSettlement.findMany({
      where: refundsOf(id),
    });
    assertOne(row.number, refunds.length);
    return this.ofPurchaseReturn(id, refunds[0], decimal(row.settledAmount));
  }

  private async expense(id: string): Promise<CorrectionTarget | null> {
    const row = await this.entries.row(MoneyEntryKind.EXPENSE, id);
    if (!row) return null;
    if (row.paymentMethodId || !row.contact) {
      const payments = await this.prisma.moneyEntryPayment.findMany({
        where: { moneyEntryId: id, status: PaymentStatus.POSTED },
      });
      assertOne(row.number, payments.length);
      return this.ofExpense(row, payments[0], decimal(row.paidAmount));
    }
    const document = { type: 'EXPENSE', id: row.id, number: row.number };
    return this.ofSettled(document, document, {
      direction: OUT,
      branchId: row.branchId,
      date: row.date,
      contact: row.contact,
      paid: decimal(row.paidAmount),
    });
  }

  // --------------------------------------------------------------- targets

  /** A document that payments of a contact settle, with the one it has. */
  private async ofSettled(
    document: CorrectionTarget['document'],
    settled: { type: string; id: string },
    row: {
      direction: PaymentDirection;
      branchId: string;
      date: Date;
      contact: { id: string; name: string };
      paid: Decimal;
    },
  ): Promise<CorrectionTarget> {
    const allocations = await this.prisma.paymentAllocation.findMany({
      where: {
        documentType: settled.type,
        documentId: settled.id,
        payment: { status: PaymentStatus.POSTED },
      },
      select: { paymentId: true },
    });
    assertOne(document.number, allocations.length);
    if (allocations.length === 0) {
      return {
        ...row,
        document,
        paymentId: null,
        paymentMethodId: null,
        other: row.paid,
        correct: (tx, user, to) =>
          this.payments.payDocumentIn(tx, user, { ...row, ...settled }, to),
        voids: null,
      };
    }
    const payment = (await this.payments.row(allocations[0].paymentId))!;
    if (payment.allocations.length > 1 || payment.advanceCreated.gt(0)) {
      throw new ConflictException(
        `${payment.number} paid more than ${document.number}: correct that payment itself (${payment.id}), with its whole amount.`,
      );
    }
    return this.ofPayment(payment, document, row.paid);
  }

  private ofExpense(
    row: MoneyEntryRow,
    payment:
      | {
          id: string;
          date: Date;
          amount: Prisma.Decimal;
          paymentMethodId: string;
        }
      | undefined,
    paid: Decimal,
  ): CorrectionTarget {
    return {
      branchId: row.branchId,
      direction: OUT,
      document: { type: row.kind, id: row.id, number: row.number },
      date: payment?.date ?? row.date,
      paymentId: payment?.id ?? null,
      paymentMethodId: payment?.paymentMethodId ?? row.paymentMethodId,
      paid,
      other: ZERO,
      correct: (tx, user, to) =>
        this.entries.correctIn(tx, user, row, payment?.id ?? null, to),
      voids: null,
    };
  }

  private async ofSaleReturn(
    id: string,
    refund: Refund | undefined,
    paid: Decimal,
  ): Promise<CorrectionTarget | null> {
    const row = await this.saleReturns.row(id);
    return (
      row && {
        ...refundTarget('SALE_RETURN', row, refund, paid),
        direction: OUT,
        correct: async (tx, user, to) => {
          await this.saleReturns.correctIn(
            tx,
            user,
            row,
            refund?.id ?? null,
            to,
          );
          return null;
        },
      }
    );
  }

  private async ofPurchaseReturn(
    id: string,
    refund: Refund | undefined,
    paid: Decimal,
  ): Promise<CorrectionTarget | null> {
    const row = await this.purchaseReturns.row(id);
    return (
      row && {
        ...refundTarget('PURCHASE_RETURN', row, refund, paid),
        direction: IN,
        correct: async (tx, user, to) => {
          await this.purchaseReturns.correctIn(
            tx,
            user,
            row,
            refund?.id ?? null,
            to,
          );
          return null;
        },
      }
    );
  }
}

interface Refund {
  id: string;
  date: Date;
  amount: Prisma.Decimal;
  paymentMethodId: string | null;
}

const refundTarget = (
  type: string,
  row: { id: string; number: string; branchId: string; date: Date },
  refund: Refund | undefined,
  paid: Decimal,
) => ({
  branchId: row.branchId,
  document: { type, id: row.id, number: row.number },
  date: refund?.date ?? row.date,
  paymentId: refund?.id ?? null,
  paymentMethodId: refund?.paymentMethodId ?? null,
  paid,
  other: paid.minus(refund?.amount.toString() ?? 0),
  voids: null,
});

/** Money given back, not what was taken off other documents. */
const refundsOf = (returnId: string) => ({
  returnId,
  status: PaymentStatus.POSTED,
  paymentMethodId: { not: null },
});

function assertPosted(status: PaymentStatus): void {
  if (status !== PaymentStatus.POSTED) {
    throw new ConflictException('This payment is already voided.');
  }
}

function assertRefund(row: {
  status: PaymentStatus;
  paymentMethodId: string | null;
}): void {
  assertPosted(row.status);
  if (!row.paymentMethodId) {
    throw new BadRequestException(
      'No money moved here: the goods were taken off another document.',
    );
  }
}

function assertOne(number: string, payments: number): void {
  if (payments > 1) {
    throw new ConflictException(
      `${number} has ${payments} payments: correct the one that is wrong, by its own id.`,
    );
  }
}
