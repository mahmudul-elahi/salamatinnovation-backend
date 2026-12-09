import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { trim, trimToNull } from '../../catalog/dto/catalog-fields.js';

export class ProductSpecInputDto {
  @ApiProperty({ description: 'The specification group, e.g. Display' })
  @IsUUID()
  groupId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'An item of that group, e.g. Size',
  })
  @IsOptional()
  @IsUUID()
  itemId?: string | null;

  @ApiProperty({ example: '6.2 inches' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  details!: string;
}

/** A row of a bulk save: the group and item by ID or by name. */
export class ProductSpecRowDto {
  @ApiPropertyOptional({ description: 'Group ID; or give `group`' })
  @IsOptional()
  @IsUUID()
  groupId?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Display',
    description: 'Group name; created when no group has it',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  group?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Item ID; or give `item`',
  })
  @IsOptional()
  @IsUUID()
  itemId?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Size',
    description:
      'Item name; created in the group when it has none by this name',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  item?: string | null;

  @ApiProperty({ example: '6.2 inches' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  details!: string;
}

export class SaveProductSpecsDto {
  @ApiProperty({ type: [ProductSpecRowDto], description: 'In display order' })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => ProductSpecRowDto)
  specs!: ProductSpecRowDto[];

  @ApiPropertyOptional({
    default: false,
    description:
      'Add these after the current rows (Laravel save-specs after a scrape) instead of replacing them',
  })
  @IsOptional()
  @IsBoolean()
  append?: boolean;
}

export class ScrapeSpecsDto {
  @ApiProperty({
    example: 'https://www.gsmarena.com/samsung_galaxy_s24-12773.php',
  })
  @Transform(trim)
  // Hosts without a dot (localhost) pass here: the fetcher refuses
  // private and local addresses with a clearer reason.
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(2000)
  url!: string;
}

export class NamedRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class ProductSpecDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: NamedRefDto })
  group!: NamedRefDto;

  @ApiProperty({ type: NamedRefDto, nullable: true })
  item!: NamedRefDto | null;

  @ApiProperty()
  details!: string;

  @ApiProperty()
  sortOrder!: number;
}

export class ScrapedSpecDto {
  @ApiProperty({ example: 'Display' })
  group!: string;

  @ApiProperty({ example: 'Size' })
  item!: string;

  @ApiProperty({ example: '6.2 inches' })
  details!: string;
}

export class ScrapeResultDto {
  @ApiProperty({ description: 'Where the page was read, after redirects' })
  url!: string;

  @ApiProperty({
    type: [ScrapedSpecDto],
    description:
      'A preview: nothing is saved. Send the rows (edited as needed) to PUT /products/:id/specs.',
  })
  specs!: ScrapedSpecDto[];
}
