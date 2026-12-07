import { BadRequestException, Injectable } from '@nestjs/common';
import { PaymentMethodType, UserKind } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { usableIn } from '../../payment-methods/payment-methods.service.js';

export interface MethodInfo {
  id: string;
  name: string;
  directorId: string | null;
}

const methodSelect = { id: true, name: true, directorId: true } as const;

/** The amount, refused unless above 0. */
export function positive(amount: string): Decimal {
  const value = new Decimal(amount);
  if (value.lte(0)) throw new BadRequestException('amount must be above 0.');
  return value;
}

/** What money entries and cash transfers share: payment methods, directors. */
@Injectable()
export class FinanceSupport {
  constructor(private readonly prisma: PrismaService) {}

  /** An active payment method usable in the branch. */
  async method(
    id: string,
    branchId: string,
    field = 'paymentMethodId',
  ): Promise<MethodInfo> {
    const method = await this.prisma.paymentMethod.findFirst({
      where: { id, isActive: true, ...usableIn(branchId) },
      select: methodSelect,
    });
    if (!method) {
      throw new BadRequestException(
        `${field}: the payment method is not active or not used in this branch.`,
      );
    }
    return method;
  }

  /** The branch's own cash, when there is no doubt which method it is. */
  async cashMethod(branchId: string, field: string): Promise<MethodInfo> {
    const methods = await this.prisma.paymentMethod.findMany({
      where: {
        type: PaymentMethodType.CASH,
        isActive: true,
        directorId: null,
        ...usableIn(branchId),
      },
      select: methodSelect,
      take: 2,
    });
    if (methods.length !== 1) {
      throw new BadRequestException(
        `Send ${field}: the branch has ${methods.length === 0 ? 'no' : 'more than one'} cash payment method.`,
      );
    }
    return methods[0];
  }

  /** A director linked to the branch (Laravel: a category of the shop). */
  async linkedDirector(
    id: string,
    branchId: string,
  ): Promise<{ id: string; name: string }> {
    const director = await this.prisma.user.findFirst({
      where: { id, kind: UserKind.DIRECTOR, deletedAt: null },
      select: {
        id: true,
        name: true,
        directorBranches: { where: { branchId }, select: { branchId: true } },
      },
    });
    if (!director) throw new BadRequestException('Director not found.');
    if (director.directorBranches.length === 0) {
      throw new BadRequestException(
        `${director.name} is not linked to this branch; link them with PUT /directors/${id}/branches.`,
      );
    }
    return { id: director.id, name: director.name };
  }
}
