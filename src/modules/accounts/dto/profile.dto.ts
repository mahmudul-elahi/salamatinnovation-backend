import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsTimeZone, ValidateIf } from 'class-validator';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';
import { AccountContactDto } from './user-account.dto.js';

/** Your own name, email, phone and title; send only what changes. */
export class UpdateOwnProfileDto extends PartialType(
  AccountContactDto,
  UPDATE_DTO_OPTIONS,
) {}

export class UpdateTimezoneDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'Asia/Dhaka',
    description:
      'IANA time zone from GET /timezones; null goes back to the business default',
  })
  @ValidateIf((_o, value) => value !== null)
  @IsTimeZone()
  timezone!: string | null;
}

export class TimeZoneDto {
  @ApiProperty({ example: 'Asia/Dhaka' }) value!: string;
  @ApiProperty({ example: '(UTC+06:00) Asia/Dhaka' }) label!: string;
  @ApiPropertyOptional({ example: '+06:00', description: 'Offset today' })
  offset!: string;
}
