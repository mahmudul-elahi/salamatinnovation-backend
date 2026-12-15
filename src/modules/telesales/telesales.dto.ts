import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
} from 'class-validator';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../common/validation/optional-not-null.js';
import { IsPhone } from '../../common/validation/phone.js';
import { IsDay, UserRefDto } from '../accounting/dto/common.dto.js';
import {
  BooleanQuery,
  Day,
  Flag,
  OptionalId,
  OptionalText,
  RequiredText,
  SortOrderField,
} from '../cms/dto/fields.js';

/** "a,b" as a list. */
const toList = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
    : value;

const Ids = (description: string) => (target: object, key: string) => {
  ApiPropertyOptional({
    type: [String],
    format: 'uuid',
    maxItems: 100,
    description: `${description}: repeat the key (?ids=a&ids=b) or send one comma-separated value (?ids=a,b)`,
  })(target, key);
  IsOptional()(target, key);
  Transform(toList)(target, key);
  IsArray()(target, key);
  ArrayMaxSize(100)(target, key);
  IsUUID(undefined, { each: true })(target, key);
};

export class TelesaleQueryDto extends PaginationDto {
  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsDay('from')
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsDay('to')
  to?: string;

  @Ids('Results')
  resultIds?: string[];

  @Ids('Salespeople')
  salesmanIds?: string[];

  @ApiPropertyOptional({ example: 'WhatsApp' })
  @IsOptional()
  @IsString()
  media?: string;

  @ApiPropertyOptional({ enum: ['existing', 'new'] })
  @IsOptional()
  @IsIn(['existing', 'new'])
  customerType?: 'existing' | 'new';
}

export class CreateTelesaleDto {
  @Day('date')
  date!: string;

  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  customerPhone!: string;

  @OptionalText(191, "Left out: the contact's name")
  customerName?: string | null;

  @OptionalText(500, "Left out: the contact's address")
  address?: string | null;

  @OptionalId('What the customer wants')
  productId?: string | null;

  @OptionalText(255, 'Something not in the catalogue; a product clears it')
  customProduct?: string | null;

  @OptionalText(50, 'Messenger, WhatsApp, Phone Call…')
  media?: string | null;

  @OptionalText(2000)
  note?: string | null;

  @OptionalId()
  resultId?: string | null;

  @OptionalId('Who called')
  salesmanId?: string | null;
}

export class UpdateTelesaleDto extends PartialType(
  CreateTelesaleDto,
  UPDATE_DTO_OPTIONS,
) {}

export class SetTelesaleResultDto {
  @OptionalId('Null: none')
  resultId!: string | null;
}

export class CheckNumberDto {
  @ApiProperty({ example: '01712345678' })
  @IsPhone()
  phone!: string;
}

export class TelesaleResultQueryDto extends PaginationDto {
  @BooleanQuery('Only those still in use')
  onlyActive?: boolean;
}

export class CreateTelesaleResultDto {
  @RequiredText(100)
  name!: string;

  @OptionalText(20, 'e.g. "orange"')
  color?: string | null;

  @SortOrderField()
  sortOrder?: number;

  @Flag(true)
  isActive?: boolean;
}

export class UpdateTelesaleResultDto extends PartialType(
  CreateTelesaleResultDto,
  UPDATE_DTO_OPTIONS,
) {}

// ----------------------------------------------------------------- responses

export class TelesaleResultDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) color!: string | null;
  @ApiProperty() sortOrder!: number;
  @ApiProperty() isActive!: boolean;
}

class TelesaleResultRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) color!: string | null;
}

class TelesaleProductDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class TelesaleDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({ type: String, nullable: true }) contactId!: string | null;
  @ApiProperty({ description: 'When the call was noted' })
  isExistingCustomer!: boolean;
  @ApiProperty({ type: String, nullable: true }) customerName!: string | null;
  @ApiProperty() customerPhone!: string;
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
  @ApiProperty({ type: TelesaleProductDto, nullable: true })
  product!: TelesaleProductDto | null;
  @ApiProperty({ type: String, nullable: true }) customProduct!: string | null;
  @ApiProperty({ type: String, nullable: true }) media!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ type: TelesaleResultRefDto, nullable: true })
  result!: TelesaleResultRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  salesman!: UserRefDto | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

class KnownCustomerDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() phone!: string;
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
}

export class NumberCheckDto {
  @ApiProperty() phone!: string;
  @ApiProperty() exists!: boolean;
  @ApiProperty({ type: KnownCustomerDto, nullable: true })
  customer!: KnownCustomerDto | null;
}
