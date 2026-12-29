import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsNumber,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { trim } from '../../catalog/dto/catalog-fields.js';

/** What a label can show; the data comes from the labels routes. */
export const LABEL_FIELDS = [
  'BARCODE',
  'CODE',
  'PRODUCT',
  'VARIANT',
  'SKU',
  'SERIAL',
  'PRICE',
  'LOGO',
  'COMPANY',
  'BRANCH',
  'TEXT',
] as const;
export const LABEL_ALIGNMENTS = ['LEFT', 'CENTER', 'RIGHT'] as const;

const Millimetres = (description: string, min = 0) =>
  function (target: object, key: string) {
    ApiProperty({ example: 2.5, minimum: min, maximum: 300, description })(
      target,
      key,
    );
    IsNumber({ maxDecimalPlaces: 2 })(target, key);
    Min(min)(target, key);
    Max(300)(target, key);
  };

export class LabelFieldDto {
  @ApiProperty({
    enum: LABEL_FIELDS,
    enumName: 'LabelFieldKey',
    description:
      'BARCODE: the bars; CODE: its digits; TEXT: the words in `text`',
  })
  @IsIn(LABEL_FIELDS)
  key!: (typeof LABEL_FIELDS)[number];

  @Millimetres('From the left edge, in mm')
  x!: number;

  @Millimetres('From the top edge, in mm')
  y!: number;

  @Millimetres('In mm', 0.5)
  width!: number;

  @Millimetres('In mm', 0.5)
  height!: number;

  @ApiPropertyOptional({ default: 8, description: 'In points' })
  @IsOptionalNotNull()
  @IsNumber({ maxDecimalPlaces: 1 })
  @Min(3)
  @Max(72)
  fontSize?: number;

  @ApiPropertyOptional({ default: false })
  @IsOptionalNotNull()
  @IsBoolean()
  bold?: boolean;

  @ApiPropertyOptional({ enum: LABEL_ALIGNMENTS, default: 'LEFT' })
  @IsOptionalNotNull()
  @IsIn(LABEL_ALIGNMENTS)
  align?: (typeof LABEL_ALIGNMENTS)[number];

  @ApiPropertyOptional({ description: 'For key TEXT' })
  @IsOptionalNotNull()
  @Transform(trim)
  @IsString()
  @MaxLength(200)
  text?: string;
}

export class CreateLabelDesignDto {
  @ApiProperty({ example: 'Phone box 50 x 25' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @Millimetres('The label, in mm', 10)
  widthMm!: number;

  @Millimetres('The label, in mm', 5)
  heightMm!: number;

  @ApiProperty({
    type: [LabelFieldDto],
    description: 'What it shows and where; all inside the label',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @ValidateNested({ each: true })
  @Type(() => LabelFieldDto)
  fields!: LabelFieldDto[];

  @ApiPropertyOptional({
    default: false,
    description:
      'The one the print screen starts with. Setting it clears the previous one.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateLabelDesignDto extends PartialType(
  CreateLabelDesignDto,
  UPDATE_DTO_OPTIONS,
) {}

export class LabelDesignQueryDto extends PaginationDto {}

class DesignUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class LabelDesignDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ example: 50 }) widthMm!: number;
  @ApiProperty({ example: 25 }) heightMm!: number;
  @ApiProperty({ type: [LabelFieldDto] }) fields!: LabelFieldDto[];
  @ApiProperty() isDefault!: boolean;
  @ApiProperty({ type: DesignUserDto, nullable: true })
  createdBy!: DesignUserDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class LabelDesignListDto implements PaginatedResult<LabelDesignDto> {
  @ApiProperty({ type: [LabelDesignDto] }) items!: LabelDesignDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
