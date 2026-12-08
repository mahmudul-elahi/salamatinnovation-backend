import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { IsMoney, IsPercent } from '../../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { trim, trimToNull } from '../../catalog/dto/catalog-fields.js';

export const EMI_MONTHS = [3, 6, 9, 12, 18, 24, 30, 36] as const;

export class EmiTenureDto {
  @ApiProperty({ enum: EMI_MONTHS })
  @IsIn(EMI_MONTHS)
  months!: number;

  @ApiProperty({ example: '3.5', description: 'Percent, for the whole period' })
  @IsPercent()
  chargeRate!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateEmiBankDto {
  @ApiProperty({ example: 'City Bank' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'city_amex',
    description: "The bank's key at the payment gateway",
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  gatewayKey?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [EmiTenureDto],
    description: 'Replaces the ones it has',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(EMI_MONTHS.length)
  @ArrayUnique((tenure: EmiTenureDto) => tenure.months)
  @ValidateNested({ each: true })
  @Type(() => EmiTenureDto)
  tenures?: EmiTenureDto[];
}

export class UpdateEmiBankDto extends PartialType(
  CreateEmiBankDto,
  UPDATE_DTO_OPTIONS,
) {}

export class EmiBankDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) gatewayKey!: string | null;
  @ApiProperty({ type: String, nullable: true }) logoUrl!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ type: [EmiTenureDto] }) tenures!: EmiTenureDto[];
}

export class EmiBankListDto {
  @ApiProperty({ type: [EmiBankDto] }) items!: EmiBankDto[];
}

export class EmiQueryDto {
  @ApiPropertyOptional({ example: '45000', description: 'The price to pay' })
  @IsOptional()
  @IsMoney()
  amount?: string;
}

class EmiPlanDto {
  @ApiProperty() months!: number;
  @ApiProperty() chargeRate!: string;
  @ApiProperty({ type: String, nullable: true, description: 'With the charge' })
  total!: string | null;
  @ApiProperty({ type: String, nullable: true }) monthly!: string | null;
}

export class EmiBankPlansDto {
  @ApiProperty() bank!: string;
  @ApiProperty({ type: String, nullable: true }) logoUrl!: string | null;
  @ApiProperty({ type: [EmiPlanDto] }) plans!: EmiPlanDto[];
}

export class EmiPlanListDto {
  @ApiProperty({ type: [EmiBankPlansDto] }) items!: EmiBankPlansDto[];
}
