import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import {
  toBoolean,
  trim,
  trimToNull,
} from '../../catalog/dto/catalog-fields.js';

/** Multipart sends text: "" means none. */
const emptyToNull = ({ value }: { value: unknown }) =>
  value === '' ? null : value;

/** The text fields sent with an image upload (multipart). */
export class AddProductImageDto {
  @ApiPropertyOptional({
    description:
      "A colour (attribute value of one of the product's attributes) the image shows; left out for every colour",
  })
  @Transform(emptyToNull)
  @IsOptional()
  @IsUUID()
  attributeValueId?: string | null;

  @ApiPropertyOptional({ example: 'Galaxy S24 in Onyx Black, front' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  altText?: string | null;

  @ApiPropertyOptional({
    description:
      'Make it the primary image of its colour. The first image of a colour always is.',
  })
  @Transform(toBoolean)
  @IsOptional()
  @IsIn([true, false])
  isPrimary?: boolean;
}

export class UpdateProductImageDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Its colour; null for every colour',
  })
  @IsOptional()
  @IsUUID()
  attributeValueId?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  altText?: string | null;

  @ApiPropertyOptional({
    enum: [true],
    description:
      'true makes it the primary image of its colour; the previous primary one stops being it',
  })
  @IsOptionalNotNull()
  @IsIn([true], {
    message:
      'isPrimary can only be set to true; pick another image as primary instead',
  })
  isPrimary?: true;
}

export class MediaOrderDto {
  @ApiProperty({
    type: [String],
    description:
      'IDs in their new order; the ones left out follow in their order',
  })
  @IsArray()
  @ArrayMaxSize(200)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

const VIDEO_FILE =
  'A READY video of the media library (GET /files?kind=VIDEO). Send this or url, not both.';

export class CreateProductVideoDto {
  @ApiPropertyOptional({
    example: 'https://www.youtube.com/watch?v=abc123',
    description: 'A video on another website. Send this or fileId, not both.',
  })
  @IsOptionalNotNull()
  @Transform(trim)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  url?: string;

  @ApiPropertyOptional({ description: VIDEO_FILE })
  @IsOptionalNotNull()
  @IsUUID()
  fileId?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'A colour the video shows; null for every colour',
  })
  @IsOptional()
  @IsUUID()
  attributeValueId?: string | null;
}

export class UpdateProductVideoDto {
  @ApiPropertyOptional({ example: 'https://www.youtube.com/watch?v=abc123' })
  @IsOptionalNotNull()
  @Transform(trim)
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @MaxLength(1000)
  url?: string;

  @ApiPropertyOptional({ description: VIDEO_FILE })
  @IsOptionalNotNull()
  @IsUUID()
  fileId?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsUUID()
  attributeValueId?: string | null;
}

export class MediaColourDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'Onyx Black' })
  value!: string;

  @ApiProperty({ type: String, nullable: true })
  colorHex!: string | null;
}

export class ProductImageDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  fileId!: string;

  @ApiProperty({ description: 'Public link (WebP)' })
  url!: string;

  @ApiProperty({ type: Number, nullable: true })
  width!: number | null;

  @ApiProperty({ type: Number, nullable: true })
  height!: number | null;

  @ApiProperty({ type: MediaColourDto, nullable: true })
  attributeValue!: MediaColourDto | null;

  @ApiProperty({ type: String, nullable: true })
  altText!: string | null;

  @ApiProperty()
  sortOrder!: number;

  @ApiProperty({ description: 'The first image shown for its colour' })
  isPrimary!: boolean;
}

export class ProductVideoDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({
    description:
      'The web address, or for an uploaded video its public link (as FileDto.url)',
  })
  url!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The uploaded video; null for a web address',
  })
  fileId!: string | null;

  @ApiProperty({ type: String, nullable: true })
  title!: string | null;

  @ApiProperty({ type: MediaColourDto, nullable: true })
  attributeValue!: MediaColourDto | null;

  @ApiProperty()
  sortOrder!: number;
}

export class ProductMediaDto {
  @ApiProperty({ type: [ProductImageDto] })
  images!: ProductImageDto[];

  @ApiProperty({ type: [ProductVideoDto] })
  videos!: ProductVideoDto[];
}
