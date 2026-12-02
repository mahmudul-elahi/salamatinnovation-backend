import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';

export class SecuritySettingsDto {
  @ApiProperty({
    description:
      'Everyone must use two-step sign-in (an authenticator-app code after the password, or a passkey). Someone with neither can only set it up until they do.',
  })
  mfaRequired!: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 30,
    description:
      'Sign a session out after this many minutes without any request (5 to 1440); null = never',
  })
  sessionIdleTimeoutMinutes!: number | null;
}

/** Send only what changes. */
export class UpdateSecuritySettingsDto {
  @ApiPropertyOptional()
  @IsOptionalNotNull()
  @IsBoolean()
  mfaRequired?: boolean;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 5,
    maximum: 1440,
    description: 'null turns the idle timeout off',
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsInt()
  @Min(5)
  @Max(1440)
  sessionIdleTimeoutMinutes?: number | null;
}
