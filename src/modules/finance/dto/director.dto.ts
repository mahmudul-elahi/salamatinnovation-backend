import { ApiProperty, OmitType, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { PASSWORD_MAX, PASSWORD_MIN } from '../../auth/dto/password.dto.js';
import { CreateUserAccountDto } from '../../accounts/dto/user-account.dto.js';
import {
  BranchRefDto,
  ContactRefDto,
  PaymentMethodRefDto,
  PeriodQueryDto,
  UserRefDto,
} from '../../accounting/dto/common.dto.js';
import { trim } from './money-entry.dto.js';

/** Laravel DirectorRequest; they set their own password from an emailed link. */
export class CreateDirectorDto extends OmitType(CreateUserAccountDto, [
  'kind',
  'phone',
  'title',
  'roleId',
] as const) {
  @ApiPropertyOptional({
    description:
      'Role ID from GET /roles. Default the role named "Director" (400 when there is none).',
  })
  @IsOptionalNotNull()
  @IsUUID()
  roleId?: string;

  @ApiProperty({ example: '+8801712345678' })
  @Transform(trim)
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'phone must be a phone number' })
  phone!: string;

  @ApiProperty({ example: 'Managing Director' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  title!: string;

  @ApiPropertyOptional({
    minLength: PASSWORD_MIN,
    maxLength: PASSWORD_MAX,
    description:
      'Their sign-in password. Without one, a new director gets an email with a link to set it. Changing it signs them out everywhere; your own is changed with POST /auth/change-password.',
  })
  @IsOptionalNotNull()
  @IsString()
  @MinLength(PASSWORD_MIN)
  @MaxLength(PASSWORD_MAX)
  password?: string;
}

export class UpdateDirectorDto extends PartialType(
  CreateDirectorDto,
  UPDATE_DTO_OPTIONS,
) {}

export class DirectorBranchesDto {
  @ApiProperty({
    type: [String],
    description:
      'Branches where their deposits and withdrawals are recorded. Branches you do not work in keep their link.',
  })
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds!: string[];
}

export class DirectorListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    description:
      'Totals of one branch; default the selected one, else every branch you work in',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

export class DirectorTotalsDto {
  @ApiProperty({ example: '50000.00' }) totalDeposit!: string;
  @ApiProperty({ example: '20000.00' }) totalWithdraw!: string;
  @ApiProperty({ example: '30000.00', description: 'Deposits - withdrawals' })
  balance!: string;
}

export class DirectorDto extends DirectorTotalsDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) title!: string | null;
  @ApiProperty() email!: string;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: '512px photo; link valid 1 hour',
  })
  photoUrl!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: '128px copy, for lists',
  })
  photoThumbUrl!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({
    type: [BranchRefDto],
    description: 'Where their deposits and withdrawals are recorded',
  })
  branches!: BranchRefDto[];
  @ApiProperty() depositCount!: number;
  @ApiProperty() withdrawalCount!: number;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-07' })
  lastDepositDate!: string | null;
  @ApiProperty({ type: String, nullable: true, example: '2026-12-07' })
  lastWithdrawalDate!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class DirectorListDto implements PaginatedResult<DirectorDto> {
  @ApiProperty({ type: [DirectorDto] }) items!: DirectorDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class DirectorBranchBalanceDto extends DirectorTotalsDto {
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
}

export class DirectorMovementQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ description: 'One director' })
  @IsOptional()
  @IsUUID()
  directorId?: string;
}

/** A deposit or withdrawal: a document, or booked by something else. */
export class DirectorMovementDto {
  @ApiProperty({ description: 'Journal line ID, unique per row' })
  lineId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The deposit or withdrawal to open and edit. Null when it is automatic: an expense paid from, or money received into, the director’s own payment method, or a journal entry.',
  })
  documentId!: string | null;
  @ApiProperty() isAutomatic!: boolean;
  @ApiProperty({ example: 'INV-000012' }) number!: string;
  @ApiProperty({ example: 'EXPENSE', description: 'What booked it' })
  type!: string;
  @ApiProperty({ example: 'Expense' }) typeLabel!: string;
  @ApiProperty({ type: String, nullable: true }) sourceId!: string | null;
  @ApiProperty({ example: '2026-12-07' }) date!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: UserRefDto }) director!: UserRefDto;
  @ApiProperty({ type: BranchRefDto }) branch!: BranchRefDto;
  @ApiProperty({ type: ContactRefDto, nullable: true })
  contact!: ContactRefDto | null;
  @ApiProperty({ type: PaymentMethodRefDto, nullable: true })
  paymentMethod!: PaymentMethodRefDto | null;
  @ApiProperty({ example: '1500.00' }) amount!: string;
  @ApiProperty() attachmentCount!: number;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

export class DirectorMovementListDto implements PaginatedResult<DirectorMovementDto> {
  @ApiProperty({ type: [DirectorMovementDto] }) items!: DirectorMovementDto[];
  @ApiProperty({ example: '50000.00', description: 'Over the whole filter' })
  totalAmount!: string;
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
