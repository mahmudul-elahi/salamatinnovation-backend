import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import {
  PayBase,
  PayBasis,
  PayComponentKind,
  PayrunStatus,
  PayslipItemType,
} from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { IsMoney } from '../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../common/validation/optional-not-null.js';
import {
  BranchRefDto,
  IsDay,
  PaymentMethodRefDto,
  UserRefDto,
} from '../accounting/dto/common.dto.js';
import { AttendanceEmployeeDto } from '../attendance/dto/attendance.dto.js';
import { toNote } from '../finance/dto/money-entry.dto.js';
import type { PayWork, SkipReason } from './payroll-calculator.js';

const KIND = { enum: PayComponentKind, enumName: 'PayComponentKind' } as const;
const BASE = { enum: PayBase, enumName: 'PayBase' } as const;
const BASIS = { enum: PayBasis, enumName: 'PayBasis' } as const;
const TEXT = { type: String, nullable: true } as const;
const SKIP_REASONS: SkipReason[] = [
  'NO_SALARY',
  'NO_BRANCH',
  'NO_SHIFT',
  'NO_ATTENDANCE',
  'HAS_PAYSLIP',
];
export const PAYSLIP_STATUSES = ['DRAFT', 'APPROVED', 'PAID'] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// ------------------------------------------------------------- components

export class CreatePayComponentDto {
  @ApiProperty({ example: 'Mobile allowance', maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    ...KIND,
    description: 'STATUTORY is a deduction the law asks for',
  })
  @IsEnum(PayComponentKind)
  kind!: PayComponentKind;

  @ApiPropertyOptional({ ...TEXT, maxLength: 500 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(500)
  description?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdatePayComponentDto extends PartialType(
  CreatePayComponentDto,
  UPDATE_DTO_OPTIONS,
) {}

export class ComponentValueDto {
  @ApiProperty()
  @IsUUID()
  componentId!: string;

  @ApiProperty({
    example: '10.00',
    description: 'Money, or a percentage up to 100',
  })
  @IsMoney()
  amount!: string;

  @ApiPropertyOptional({
    ...BASE,
    default: PayBase.FIXED,
    description: 'PERCENT_GROSS is for deductions only',
  })
  @IsOptionalNotNull()
  @IsEnum(PayBase)
  base?: PayBase;
}

export class SetComponentValueDto extends OmitType(ComponentValueDto, [
  'amount',
] as const) {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '10.00',
    description:
      'Money, or a percentage up to 100. null clears the value, like leaving the component out; "0" is a value of nothing',
  })
  @ValidateIf((o: SetComponentValueDto) => o.amount !== null)
  @IsMoney()
  amount!: string | null;
}

export class SetComponentValuesDto {
  @ApiProperty({
    type: [SetComponentValueDto],
    description:
      'All of them: a component left out, or with amount null, loses its value',
  })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => SetComponentValueDto)
  values!: SetComponentValueDto[];
}

export class PayComponentDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty(KIND) kind!: PayComponentKind;
  @ApiProperty(TEXT) description!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty(BASE) base!: PayBase;
  @ApiProperty({
    ...TEXT,
    description: 'null: not part of payruns unless they name it',
  })
  amount!: string | null;
}

export class PayComponentListDto {
  @ApiProperty({ type: [PayComponentDto] }) items!: PayComponentDto[];
}

// ---------------------------------------------------------------- payruns

export class CreatePayrunDto {
  @ApiPropertyOptional({
    example: '2026-11-01',
    description:
      'First day. Leave out with `to` for the last month or week that is over (settings)',
  })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2026-11-30' })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @ApiPropertyOptional({ type: [String], description: 'Default: all' })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  departmentIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Only these employees; departmentIds then does nothing',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID(undefined, { each: true })
  employeeIds?: string[];

  @ApiPropertyOptional({ ...BASIS, description: 'Default: the HR settings' })
  @IsOptionalNotNull()
  @IsEnum(PayBasis)
  basis?: PayBasis;

  @ApiPropertyOptional({ description: 'Default: the HR settings' })
  @IsOptionalNotNull()
  @IsBoolean()
  considerOvertime?: boolean;

  @ApiPropertyOptional({
    type: [ComponentValueDto],
    description:
      'Allowances and deductions of this payrun; default: the saved values. Not used with basis NONE.',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ComponentValueDto)
  components?: ComponentValueDto[];

  @ApiPropertyOptional({ ...TEXT, maxLength: 1000 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class PayrunDefaultsDto {
  @ApiProperty({ example: '2026-11-01' }) from!: string;
  @ApiProperty({ example: '2026-11-30' }) to!: string;
  @ApiProperty(BASIS) basis!: PayBasis;
  @ApiProperty() considerOvertime!: boolean;
  @ApiProperty({ description: 'Employees it would look at' })
  employees!: number;
  @ApiProperty({ type: [PayComponentDto] }) components!: PayComponentDto[];
}

export class SkippedEmployeeDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'EMP-0004' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty({
    enum: SKIP_REASONS,
    description: 'HAS_PAYSLIP: for some of these days, in another payrun',
  })
  reason!: SkipReason;
}

export class PayrunDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Payroll November 2026' }) name!: string;
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
  @ApiProperty(BASIS) basis!: PayBasis;
  @ApiProperty() considerOvertime!: boolean;
  @ApiProperty(TEXT) note!: string | null;
  @ApiProperty({ enum: PayrunStatus, enumName: 'PayrunStatus' })
  status!: PayrunStatus;
  @ApiProperty() payslips!: number;
  @ApiProperty() paidPayslips!: number;
  @ApiProperty({ example: '250000.00' }) totalNet!: string;
  @ApiProperty({ type: [SkippedEmployeeDto] }) skipped!: SkippedEmployeeDto[];
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  approvedBy!: UserRefDto | null;
  @ApiProperty({ type: Date, nullable: true }) approvedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class PayrunListDto {
  @ApiProperty({ type: [PayrunDto] }) items!: PayrunDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

// --------------------------------------------------------------- payslips

export class OwnPayslipQueryDto extends PaginationDto {
  @ApiPropertyOptional({ example: 2026 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}

export class PayslipQueryDto extends OwnPayslipQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  payrunId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  employeeId?: string;

  @ApiPropertyOptional({ enum: PAYSLIP_STATUSES })
  @IsOptional()
  @IsIn(PAYSLIP_STATUSES)
  status?: PayslipStatus;
}

export class PayslipLineInputDto {
  @ApiProperty({ enum: ['EARNING', 'DEDUCTION'] })
  @IsIn(['EARNING', 'DEDUCTION'])
  type!: 'EARNING' | 'DEDUCTION';

  @ApiProperty({ example: 'Eid bonus', maxLength: 150 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  label!: string;

  @ApiProperty({ example: '5000.00' })
  @IsMoney()
  amount!: string;
}

export class SetPayslipLinesDto {
  @ApiProperty({
    type: [PayslipLineInputDto],
    description: 'Replaces the lines added by hand',
  })
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => PayslipLineInputDto)
  lines!: PayslipLineInputDto[];
}

/** A whole payrun, or some payslips. */
export class PickPayslipsDto {
  @ApiPropertyOptional({
    description: 'All of its payslips still to do',
  })
  @IsOptional()
  @IsUUID()
  payrunId?: string;

  @ApiPropertyOptional({ type: [String], description: 'Or these' })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(1000)
  @IsUUID(undefined, { each: true })
  payslipIds?: string[];
}

export class PayPayslipsDto extends PickPayslipsDto {
  @ApiProperty({ description: "Usable in the payslips' branches" })
  @IsUUID()
  paymentMethodId!: string;

  @ApiPropertyOptional({ example: '2026-12-05', description: 'Default: today' })
  @IsOptional()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional({ ...TEXT, maxLength: 500 })
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(500)
  note?: string | null;
}

export class SendResultDto {
  @ApiProperty({ description: 'Emails on their way' }) queued!: number;
}

export class SalaryPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ type: PaymentMethodRefDto })
  paymentMethod!: PaymentMethodRefDto;
  @ApiProperty() date!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() payslips!: number;
  @ApiProperty(TEXT) note!: string | null;
}

export class SalaryPaymentListDto {
  @ApiProperty({ type: [SalaryPaymentDto], description: 'One per branch' })
  items!: SalaryPaymentDto[];
}

export class PayslipItemDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: PayslipItemType, enumName: 'PayslipItemType' })
  type!: PayslipItemType;
  @ApiProperty() label!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() isManual!: boolean;
}

export class PayWorkDto implements PayWork {
  @ApiProperty() days!: number;
  @ApiProperty({ description: 'Days off, holidays and paid leave' })
  paidDays!: number;
  @ApiProperty() attendedDays!: number;
  @ApiProperty() absentDays!: number;
  @ApiProperty() lateDays!: number;
  @ApiProperty() scheduledMinutes!: number;
  @ApiProperty({ description: 'Work, paid days and paid leave' })
  countedMinutes!: number;
  @ApiProperty() overtimeMinutes!: number;
  @ApiProperty({
    description:
      'Worked on holidays, in the "Holiday work" line. 0 on payslips from before 2026-12-30',
  })
  holidayMinutes!: number;
  @ApiProperty({
    description:
      'Worked on days off, in the "Day off work" line. 0 on older payslips',
  })
  dayOffMinutes!: number;
}

export class PayrunRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty(BASIS) basis!: PayBasis;
}

export class PayslipPaymentDto {
  @ApiProperty() id!: string;
  @ApiProperty() date!: string;
  @ApiProperty({ type: PaymentMethodRefDto })
  paymentMethod!: PaymentMethodRefDto;
}

export class PayslipDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: PayrunRefDto }) payrun!: PayrunRefDto;
  @ApiProperty({ type: AttendanceEmployeeDto })
  employee!: AttendanceEmployeeDto;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty() from!: string;
  @ApiProperty() to!: string;
  @ApiProperty({ enum: PAYSLIP_STATUSES }) status!: PayslipStatus;
  @ApiProperty({ description: 'For the whole period, before counting days' })
  basicSalary!: string;
  @ApiProperty() earnings!: string;
  @ApiProperty() deductions!: string;
  @ApiProperty() netSalary!: string;
  @ApiProperty({ type: [PayslipItemDto] }) items!: PayslipItemDto[];
  @ApiProperty({ type: PayWorkDto }) work!: PayWorkDto;
  @ApiProperty({ type: Date, nullable: true }) sentAt!: Date | null;
  @ApiProperty({ type: PayslipPaymentDto, nullable: true })
  payment!: PayslipPaymentDto | null;
}

export class PayslipListDto {
  @ApiProperty({ type: [PayslipDto] }) items!: PayslipDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
