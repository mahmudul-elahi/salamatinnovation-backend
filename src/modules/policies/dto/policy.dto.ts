import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** "return-policy": lowercase words joined by hyphens (Laravel's widget type). */
export const POLICY_KEY_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class PolicyOwnerQueryDto {
  @ApiPropertyOptional({
    description:
      "An online store's ID for its own texts; leave out for the shared texts every store shows unless it has its own",
  })
  @IsOptional()
  @IsUUID()
  storefrontId?: string;
}

export class UpsertPolicyDto extends PolicyOwnerQueryDto {
  @ApiPropertyOptional({
    example: 'Return Policy',
    description:
      'Defaults to the key in words ("return-policy" → "Return Policy")',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(190)
  title?: string;

  @ApiProperty({
    description:
      'HTML from the editor. Storefronts must sanitise it before showing it (e.g. DOMPurify).',
  })
  @IsString()
  @MaxLength(200_000)
  body!: string;
}

class StorefrontRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'tekzo' }) slug!: string;
  @ApiProperty({ example: 'Tekzo' }) name!: string;
}

export class PolicyDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'return-policy' }) key!: string;
  @ApiProperty({ example: 'Return Policy' }) title!: string;
  @ApiProperty() body!: string;
  @ApiPropertyOptional({
    type: StorefrontRefDto,
    nullable: true,
    description: 'The online store it belongs to; null for a shared text',
  })
  storefront!: StorefrontRefDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PolicyKeyDto {
  @ApiProperty({ example: 'return-policy' }) key!: string;
  @ApiProperty({ example: 'Return Policy' }) title!: string;
  @ApiProperty({
    description: 'false for a key someone added besides the standard ones',
  })
  isStandard!: boolean;
  @ApiProperty({ description: 'The shared text is written' })
  hasText!: boolean;
}

export class PolicyKeyListDto {
  @ApiProperty({ type: [PolicyKeyDto] }) items!: PolicyKeyDto[];
}

export class PolicyListDto {
  @ApiProperty({ type: [PolicyDto] }) items!: PolicyDto[];
}
