import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const LOOKUP_DEFAULT_LIMIT = 20;
export const LOOKUP_MAX_LIMIT = 50;

/** "a,b" or repeated ?ids=a&ids=b; anything else is left for IsUUID to refuse. */
const toList = ({ value }: { value: unknown }) => {
  const parts: unknown[] =
    typeof value === 'string'
      ? value.split(',')
      : Array.isArray(value)
        ? value
        : [];
  if (value === undefined || value === null) return undefined;
  if (!parts.length) return value;
  return parts
    .map((v) => (typeof v === 'string' ? v.trim() : v))
    .filter((v) => v !== '');
};

export class LookupQueryDto {
  @ApiPropertyOptional({
    description: 'Matches names (and codes, where there are any)',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    default: LOOKUP_DEFAULT_LIMIT,
    minimum: 1,
    maximum: LOOKUP_MAX_LIMIT,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(LOOKUP_MAX_LIMIT)
  limit?: number;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Return these items (comma-separated IDs), e.g. to show the values already chosen; search is ignored',
  })
  @IsOptional()
  @Transform(toList)
  @ArrayMaxSize(LOOKUP_MAX_LIMIT)
  @IsUUID('all', { each: true })
  ids?: string[];
}

export class LookupItemDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'What the select box shows' })
  label!: string;
}

export class LookupListDto {
  @ApiProperty({
    type: [LookupItemDto],
    description:
      "Items carry more fields per kind: LookupItemsByKind names each kind's item schema",
  })
  items!: LookupItemDto[];
}

export class LookupKindDto {
  @ApiProperty({ example: 'payment-methods' }) kind!: string;
  @ApiProperty() description!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Permission it needs; null: any signed-in user',
  })
  permission!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'Extra query parameters it reads',
  })
  filters!: Record<string, string>;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'PosSerialLookupItemDto',
    description:
      'The schema in the spec of each item (also in LookupItemsByKind); null: id and label only',
  })
  itemSchema!: string | null;
}

/** `GET /lookups/employees` and `/lookups/sellers`. The id is the user's. */
export class EmployeeLookupItemDto extends LookupItemDto {
  @ApiProperty({ example: 'EMP-0012' }) employeeCode!: string;
  @ApiProperty({ example: 'Sales Executive' }) designation!: string;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ type: String, nullable: true }) photoThumbUrl!: string | null;
}

export class LookupKindListDto {
  @ApiProperty({ type: [LookupKindDto] }) items!: LookupKindDto[];
}
