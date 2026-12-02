import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { UserKind } from '@prisma/client';
import { BranchSummaryDto } from '../../branches/dto/branch.dto.js';

export class MessageResponseDto {
  @ApiProperty()
  message!: string;
}

export class UserRoleDto {
  @ApiProperty({
    example: 'Store Manager',
    description: '"Super Admin" for the super admin',
  })
  name!: string;

  @ApiProperty({
    description: 'True for the one super admin: every permission, every branch',
  })
  isSuperAdmin!: boolean;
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
    type: UserRoleDto,
    description:
      'Always set. For the super admin: { name: "Super Admin", isSuperAdmin: true }. Decide what to show from permissions, not from the role.',
  })
  role!: UserRoleDto;

  @ApiProperty({ type: [String], example: ['employees:read'] })
  permissions!: string[];

  @ApiProperty({
    type: [BranchSummaryDto],
    description:
      'Every branch the user can work in: their assigned branches, or every active branch for users with branches:access_all (the super admin always has it), who also see all branches together when they send no X-Branch-Id.',
  })
  branches!: BranchSummaryDto[];
}

export class ProfileDto extends AuthUserDto {
  @ApiProperty({
    enum: UserKind,
    enumName: 'UserKind',
    description: 'STAFF, or DIRECTOR for owners and investors',
  })
  kind!: UserKind;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Managing Director',
  })
  title!: string | null;

  @ApiProperty({
    example: 'Asia/Dhaka',
    description:
      'IANA time zone to show dates in: their own choice, or the business default. The API always sends UTC.',
  })
  timezone!: string;

  @ApiProperty({
    description:
      'True while they have not chosen a time zone (PATCH /me/timezone)',
  })
  timezoneIsDefault!: boolean;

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

export class SetupTokenDto {
  @ApiProperty({ description: 'The account the link sets the password for' })
  email!: string;

  @ApiProperty()
  name!: string;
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
