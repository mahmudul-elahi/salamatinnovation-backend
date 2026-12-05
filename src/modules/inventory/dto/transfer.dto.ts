import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { BranchRefDto, StockVariantDto, UserRefDto } from './common.dto.js';
import {
  MAX_DOCUMENT_ITEMS,
  MAX_LINE_QUANTITY,
  StockDocumentDto,
  StockDocumentInputDto,
  StockDocumentListQueryDto,
} from './document.dto.js';
import { MovementSerialDto } from './stock.dto.js';

export class TransferItemInputDto {
  @ApiPropertyOptional({
    description: 'A unit of a serial product (from lookups/transfer-serials)',
  })
  @IsOptional()
  @IsUUID()
  serialUnitId?: string;

  @ApiPropertyOptional({
    description: 'Or its serial number, as scanned',
    example: '356789104512345',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  serial?: string;

  @ApiPropertyOptional({
    description: 'A product without serial numbers, with quantity',
  })
  @IsOptional()
  @IsUUID()
  variantId?: string;

  @ApiPropertyOptional({ minimum: 1, maximum: MAX_LINE_QUANTITY })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_LINE_QUANTITY)
  quantity?: number;
}

export class CreateTransferDto extends StockDocumentInputDto {
  @ApiPropertyOptional({
    description: 'Sending branch; default the selected one (X-Branch-Id)',
  })
  @IsOptional()
  @IsUUID()
  fromBranchId?: string;

  @ApiProperty({ description: 'Receiving branch (lookups/stock-branches)' })
  @IsUUID()
  toBranchId!: string;

  @ApiProperty({
    type: [TransferItemInputDto],
    description:
      'Each line is one unit (serialUnitId or serial) or a variant with quantity',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_DOCUMENT_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => TransferItemInputDto)
  items!: TransferItemInputDto[];
}

export class TransferListQueryDto extends StockDocumentListQueryDto {
  @ApiPropertyOptional({ description: 'Sent from or to this branch' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  fromBranchId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  toBranchId?: string;
}

export class ApproveTransferDto {
  @ApiPropertyOptional({
    description: 'Who gave the goods (lookups/employees of the sending branch)',
  })
  @IsOptional()
  @IsUUID()
  handedOverById?: string;

  @ApiPropertyOptional({ description: 'Who took them' })
  @IsOptional()
  @IsUUID()
  receivedById?: string;
}

export class TransferDto extends StockDocumentDto {
  @ApiProperty({ type: BranchRefDto })
  fromBranch!: BranchRefDto;

  @ApiProperty({ type: BranchRefDto })
  toBranch!: BranchRefDto;

  @ApiProperty({ description: 'Units on it' })
  units!: number;

  @ApiProperty({ type: UserRefDto, nullable: true })
  handedOverBy!: UserRefDto | null;

  @ApiProperty({ type: UserRefDto, nullable: true })
  receivedBy!: UserRefDto | null;
}

export class TransferItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: StockVariantDto })
  variant!: StockVariantDto;

  @ApiProperty({ type: MovementSerialDto, nullable: true })
  serialUnit!: MovementSerialDto | null;

  @ApiProperty()
  quantity!: number;
}

export class TransferDetailDto extends TransferDto {
  @ApiProperty({ type: [TransferItemDto] })
  items!: TransferItemDto[];
}

export class TransferListDto implements PaginatedResult<TransferDto> {
  @ApiProperty({ type: [TransferDto] })
  items!: TransferDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
