import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentMethodType } from '@prisma/client';
import { IsISO8601, IsOptional, IsUUID, Matches } from 'class-validator';
import {
  LargeLimit,
  MAX_LARGE_LIMIT,
  MAX_LIMIT,
  PaginationDto,
} from '../../../common/pagination/pagination.dto.js';

export { BranchRefDto, UserRefDto } from '../../inventory/dto/common.dto.js';
export {
  branchRefSelect,
  userRefSelect,
} from '../../inventory/dto/common.dto.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A YYYY-MM-DD query or body field. */
export const IsDay = (field: string) =>
  applyDecorators(
    Matches(DAY, { message: `${field} must be YYYY-MM-DD` }),
    IsISO8601({ strict: true }, { message: `${field} must be a real date` }),
  );

export class ContactRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty({ type: String, nullable: true })
  businessName!: string | null;

  @ApiProperty({ example: '+8801712345678' })
  phone!: string;
}

export const contactRefSelect = {
  id: true,
  name: true,
  businessName: true,
  phone: true,
} as const;

export class PaymentMethodRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'Cash' })
  name!: string;

  @ApiProperty({ enum: PaymentMethodType, enumName: 'PaymentMethodType' })
  type!: PaymentMethodType;
}

export const paymentMethodRefSelect = {
  id: true,
  name: true,
  type: true,
} as const;

export class EntryRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'JV-000123' })
  number!: string;
}

/** A period and a branch, with pages. */
export class PeriodQueryDto extends PaginationDto {
  @LargeLimit(
    `At most ${MAX_LIMIT}, or ${MAX_LARGE_LIMIT} when from and to are the same day`,
  )
  override limit: number = 20;

  override maxLimit(): number {
    return this.from && this.from === this.to ? MAX_LARGE_LIMIT : MAX_LIMIT;
  }

  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'From this day (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'To this day (YYYY-MM-DD)',
  })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @ApiPropertyOptional({
    description:
      'One branch; default the selected one (X-Branch-Id), else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

/**
 * The method that moved the largest share of the money (the first one on a
 * tie), or null when none did.
 */
export function mainMethod<M extends { id: string }>(
  moves: { amount: { toString(): string }; paymentMethod: M | null }[],
): M | null {
  const totals = new Map<string, { method: M; amount: number }>();
  for (const move of moves) {
    if (!move.paymentMethod) continue;
    const entry = totals.get(move.paymentMethod.id) ?? {
      method: move.paymentMethod,
      amount: 0,
    };
    entry.amount += Number(move.amount.toString());
    totals.set(move.paymentMethod.id, entry);
  }
  let best: { method: M; amount: number } | null = null;
  for (const entry of totals.values()) {
    if (!best || entry.amount > best.amount) best = entry;
  }
  return best?.method ?? null;
}
