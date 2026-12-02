import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiServiceUnavailableResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../../common/decorators/public.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { AUTH_THROTTLE } from '../auth.constants.js';
import { AllowWithoutMfa } from '../decorators/allow-without-mfa.decorator.js';
import { PasswordService } from '../services/password.service.js';
import {
  ChangePasswordDto,
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyOtpDto,
} from '../dto/password.dto.js';
import {
  ChangePasswordResponseDto,
  MessageResponseDto,
  OtpRequestedDto,
  OtpVerifiedDto,
  SetupTokenDto,
} from '../dto/auth-response.dto.js';

@ApiTags('Authentication')
@Controller('auth')
export class PasswordController {
  constructor(private readonly passwordService: PasswordService) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Request a 6-digit OTP code to reset password',
    description:
      'Sends a 6-digit OTP valid for 10 minutes to the email, if it is registered.',
  })
  @ApiOkResponse({ type: OtpRequestedDto })
  @ApiServiceUnavailableResponse({
    description: 'Email is not set up, so no code can be sent.',
  })
  forgotPassword(@Body() dto: ForgotPasswordDto) {
    return this.passwordService.forgotPassword(dto);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Verify 6-digit OTP code',
    description: 'Returns a single-use resetToken valid for 15 minutes.',
  })
  @ApiOkResponse({ type: OtpVerifiedDto })
  verifyOtp(@Body() dto: VerifyOtpDto) {
    return this.passwordService.verifyOtp(dto);
  }

  @Public()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Get('set-password/:token')
  @ApiOperation({
    summary: 'Check a set-password link before using it',
    description:
      'For the set-password page: 200 with the account while the token from the emailed link still works, 404 once it expired or was used. Does not use the token up; set the password with POST /auth/reset-password.',
  })
  @ApiOkResponse({ type: SetupTokenDto })
  @ApiNotFoundResponse({ description: 'Expired, already used, or unknown.' })
  checkSetupToken(@Param('token', ParseUUIDPipe) token: string) {
    return this.passwordService.checkSetupToken(token);
  }

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Set a new password with a resetToken or a set-password link token',
    description:
      'Takes the resetToken from verify-otp, or the token from the set-password link emailed to a new employee. Updates the password and signs out every existing session.',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.passwordService.resetPassword(dto);
  }

  @Throttle(AUTH_THROTTLE)
  @AllowWithoutMfa()
  @Post('change-password')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Change password for currently authenticated user',
    description:
      'Signs out every other session and returns a fresh token pair for this one.',
  })
  @ApiOkResponse({ type: ChangePasswordResponseDto })
  changePassword(
    @CurrentUser() user: RequestUser,
    @Body() dto: ChangePasswordDto,
  ) {
    return this.passwordService.changePassword(user.id, user.sessionId, dto);
  }
}
