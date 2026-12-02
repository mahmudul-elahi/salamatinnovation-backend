import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  Client,
  type ClientInfo,
} from '../../../common/decorators/client-info.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { Public } from '../../../common/decorators/public.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { AUTH_THROTTLE } from '../auth.constants.js';
import { AllowWithoutMfa } from '../decorators/allow-without-mfa.decorator.js';
import { AuthResponseDto } from '../dto/auth-response.dto.js';
import {
  MfaStatusDto,
  RecoveryCodesDto,
  SecondFactorDto,
  TotpCodeDto,
  TotpEnabledDto,
  TotpSetupDto,
  VerifyMfaDto,
} from '../dto/mfa.dto.js';
import { MfaService } from '../services/mfa.service.js';

/** Two-step sign-in with an authenticator app (your own account). */
@ApiTags('Two-step sign-in')
@Controller('auth/mfa')
@AllowWithoutMfa()
export class MfaController {
  constructor(private readonly mfa: MfaService) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Second sign-in step: the code after the password',
    description:
      'When POST /auth/login answers { mfaRequired: true, mfaToken }, send the mfaToken with a code from the authenticator app (or a recovery code) to get the tokens. 5 tries per sign-in; the token lasts 5 minutes.',
  })
  @ApiOkResponse({ type: AuthResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Wrong or used code, or the sign-in expired.',
  })
  verify(@Body() dto: VerifyMfaDto, @Client() client: ClientInfo) {
    return this.mfa.completeChallenge(dto.mfaToken, dto, client);
  }

  @Get()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Your two-step sign-in status' })
  @ApiOkResponse({ type: MfaStatusDto })
  status(@CurrentUser() actor: RequestUser) {
    return this.mfa.status(actor);
  }

  @Post('totp/setup')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Start setting up an authenticator app',
    description:
      'Returns a secret and an otpauth:// link to show as a QR code. Nothing changes until POST /auth/mfa/totp/enable confirms a code (within 10 minutes).',
  })
  @ApiOkResponse({ type: TotpSetupDto })
  @ApiConflictResponse({ description: 'Already on.' })
  setup(@CurrentUser() actor: RequestUser) {
    return this.mfa.startTotpSetup(actor);
  }

  @Post('totp/enable')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Confirm the app with a code and turn two-step sign-in on',
    description:
      'Returns the recovery codes (shown only now) and new tokens for this session, which now counts as two-step. Store the new refresh token.',
  })
  @ApiOkResponse({ type: TotpEnabledDto })
  @ApiBadRequestResponse({ description: 'Wrong code, or the setup expired.' })
  enable(@CurrentUser() actor: RequestUser, @Body() dto: TotpCodeDto) {
    return this.mfa.enableTotp(actor, dto.code);
  }

  @Post('totp/disable')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Turn two-step sign-in off',
    description: 'Needs a code from the app or a recovery code.',
  })
  @ApiNoContentResponse()
  @ApiForbiddenResponse({
    description: 'Your organisation requires two-step sign-in.',
  })
  async disable(
    @CurrentUser() actor: RequestUser,
    @Body() dto: SecondFactorDto,
  ): Promise<void> {
    await this.mfa.disableTotp(actor, dto);
  }

  @Post('recovery-codes')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Make new recovery codes',
    description:
      'Needs a code from the app. The earlier recovery codes stop working.',
  })
  @ApiOkResponse({ type: RecoveryCodesDto })
  recoveryCodes(@CurrentUser() actor: RequestUser, @Body() dto: TotpCodeDto) {
    return this.mfa.regenerateRecoveryCodes(actor, dto.code);
  }
}
