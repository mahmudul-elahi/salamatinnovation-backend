import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { AuthResponseDto } from './auth-response.dto.js';

const CODE = /^\s*\d{3}\s?\d{3}\s*$/;

/** A code from the authenticator app. */
export class TotpCodeDto {
  @ApiProperty({ example: '492039', description: '6 digits from the app' })
  @IsString()
  @Matches(CODE, { message: 'code must be the 6 digits from the app' })
  code!: string;
}

/** Proof of the second factor: an app code, or a recovery code. */
export class SecondFactorDto {
  @ApiPropertyOptional({
    example: '492039',
    description: 'From the authenticator app; or send recoveryCode',
  })
  @ValidateIf((o: SecondFactorDto) => o.recoveryCode === undefined)
  @IsString()
  @Matches(CODE, { message: 'code must be the 6 digits from the app' })
  code?: string;

  @ApiPropertyOptional({
    example: 'k7pq-2xmd',
    description: 'One of the recovery codes, if the phone is not at hand',
  })
  @ValidateIf((o: SecondFactorDto) => o.code === undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(32)
  recoveryCode?: string;
}

export class VerifyMfaDto extends SecondFactorDto {
  @ApiProperty({ description: 'mfaToken from the login response' })
  @IsUUID()
  mfaToken!: string;
}

export class MfaChallengeDto {
  @ApiProperty({
    enum: [true],
    description:
      'The password was right; send a code to POST /auth/mfa/verify to finish signing in',
  })
  mfaRequired!: true;

  @ApiProperty({ description: 'Valid 5 minutes, for one sign-in' })
  mfaToken!: string;

  @ApiProperty({ type: [String], example: ['totp', 'recovery_code'] })
  methods!: ('totp' | 'recovery_code')[];

  @ApiProperty({ example: 300 })
  expiresInSeconds!: number;
}

export class MfaStatusDto {
  @ApiProperty({ description: 'An authenticator app is set up' })
  totpEnabled!: boolean;

  @ApiPropertyOptional({ type: Date, nullable: true })
  totpEnabledAt!: Date | null;

  @ApiProperty({ description: 'Unused recovery codes left' })
  recoveryCodesLeft!: number;

  @ApiProperty({
    description: 'Passkeys registered (they also count as two-step)',
  })
  passkeys!: number;

  @ApiProperty({
    description: 'The organisation requires two-step sign-in for everyone',
  })
  required!: boolean;

  @ApiProperty({
    description:
      'This session passed two-step sign-in. When `required` is true and this is false, only setting it up (or signing in with a passkey) is possible.',
  })
  sessionVerified!: boolean;
}

export class TotpSetupDto {
  @ApiProperty({
    example: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    description: 'For typing into the app when the QR code cannot be scanned',
  })
  secret!: string;

  @ApiProperty({
    example:
      'otpauth://totp/Salamat%20POS%20%26%20ERP%3Arahim%40example.com?secret=...',
    description: 'Show it as a QR code for the app to scan',
  })
  otpauthUrl!: string;

  @ApiProperty({ example: 600, description: 'Confirm a code within this time' })
  expiresInSeconds!: number;
}

export class RecoveryCodesDto {
  @ApiProperty({
    type: [String],
    example: ['k7pq-2xmd', 'h3zr-9wtc'],
    description:
      'Shown only now. Each lets you sign in once without the app; earlier codes no longer work.',
  })
  recoveryCodes!: string[];
}

/**
 * The app is on: recovery codes (shown once) and a new token pair, since this
 * session now counts as two-step.
 */
export class TotpEnabledDto extends AuthResponseDto {
  @ApiProperty({ type: [String] })
  recoveryCodes!: string[];
}
