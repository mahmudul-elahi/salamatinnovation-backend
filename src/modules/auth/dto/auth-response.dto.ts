import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BranchSummaryDto } from '../../branches/dto/branch.dto.js';

export class MessageResponseDto {
  @ApiProperty()
  message!: string;
}

export class RoleSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'Store Manager' })
  name!: string;
}

export class AuthUserDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  email!: string;

  @ApiProperty({ example: 'Rahim Uddin' })
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  phone?: string | null;

  @ApiProperty({
    description:
      'The one super admin: passes every permission check and works in every branch.',
  })
  isSuperAdmin!: boolean;

  @ApiPropertyOptional({
    type: RoleSummaryDto,
    nullable: true,
    description: 'Null for the super admin, who has no role.',
  })
  role!: RoleSummaryDto | null;

  @ApiProperty({ type: [String], example: ['employees:read'] })
  permissions!: string[];

  @ApiProperty({
    type: [BranchSummaryDto],
    description:
      'Every branch the user can work in: their assigned branches, or every active branch when allBranches is true. Send one as X-Branch-Id.',
  })
  branches!: BranchSummaryDto[];

  @ApiProperty({
    description:
      'True for the super admin and users with branches:access_all: they work in every branch, including ones created later.',
  })
  allBranches!: boolean;
}

export class ProfileDto extends AuthUserDto {
  @ApiProperty()
  isActive!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class TokenPairDto {
  @ApiProperty()
  accessToken!: string;

  @ApiProperty({
    description: 'Single-use: each refresh returns a new refresh token',
  })
  refreshToken!: string;

  @ApiProperty({ example: 'Bearer' })
  tokenType!: 'Bearer';
}

export class AuthResponseDto extends TokenPairDto {
  @ApiProperty({ type: AuthUserDto })
  user!: AuthUserDto;
}

export class ChangePasswordResponseDto extends AuthResponseDto {
  @ApiProperty()
  message!: string;
}

export class OtpRequestedDto extends MessageResponseDto {
  @ApiProperty({ example: 600 })
  expiresInSeconds!: number;
}

export class OtpVerifiedDto extends MessageResponseDto {
  @ApiProperty({
    description: 'Pass to reset-password; valid for 15 minutes, single use',
  })
  resetToken!: string;
}

export class PasskeySummaryDto {
  @ApiProperty()
  id!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  name!: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  deviceType!: string | null;

  @ApiProperty()
  backedUp!: boolean;

  @ApiProperty()
  createdAt!: Date;

  @ApiPropertyOptional({ type: Date, nullable: true })
  lastUsedAt!: Date | null;
}

export class PasskeyRegisteredDto extends MessageResponseDto {
  @ApiProperty({ type: PasskeySummaryDto })
  passkey!: Pick<PasskeySummaryDto, 'id' | 'name' | 'deviceType' | 'createdAt'>;
}
