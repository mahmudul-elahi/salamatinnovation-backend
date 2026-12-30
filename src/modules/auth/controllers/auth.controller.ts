import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { AllowWithoutMfa } from '../decorators/allow-without-mfa.decorator.js';
import { MfaChallengeDto } from '../dto/mfa.dto.js';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../../common/decorators/public.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import {
  Client,
  type ClientInfo,
} from '../../../common/decorators/client-info.decorator.js';
import { AUTH_THROTTLE, REFRESH_THROTTLE } from '../auth.constants.js';
import { AuthService } from '../services/auth.service.js';
import { LoginDto, RefreshTokenDto } from '../dto/login.dto.js';
import {
  AuthResponseDto,
  MessageResponseDto,
  ProfileDto,
  TokenPairDto,
} from '../dto/auth-response.dto.js';

@ApiTags('Authentication')
@ApiExtraModels(AuthResponseDto, MfaChallengeDto)
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Public()
  @Throttle(AUTH_THROTTLE)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Log in with email and password',
    description:
      'Returns the tokens, or, for someone with two-step sign-in, { mfaRequired: true, mfaToken }: finish with POST /auth/mfa/verify.',
  })
  @ApiOkResponse({
    schema: {
      oneOf: [
        { $ref: getSchemaPath(AuthResponseDto) },
        { $ref: getSchemaPath(MfaChallengeDto) },
      ],
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Invalid credentials or inactive account.',
  })
  login(@Body() dto: LoginDto, @Client() client: ClientInfo) {
    return this.authService.login(dto, client);
  }

  @Public()
  @Throttle(REFRESH_THROTTLE)
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Exchange a refresh token for a new token pair',
    description:
      'Refresh tokens are single use: store the new refreshToken from the response. The old one still works for 30 seconds, for a page that was left before it got the answer. At most 60 a minute per login session; over that 429 with Retry-After (seconds).',
  })
  @ApiOkResponse({ type: TokenPairDto })
  refresh(@Body() dto: RefreshTokenDto) {
    return this.authService.refresh(dto.refreshToken);
  }

  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Revoke a refresh token (log out this session)' })
  @ApiOkResponse({ type: MessageResponseDto })
  logout(@Body() dto: RefreshTokenDto) {
    return this.authService.logout(dto.refreshToken);
  }

  @Post('logout-all')
  @AllowWithoutMfa()
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @ApiOperation({
    summary: 'Revoke every access and refresh token of the current user',
  })
  @ApiOkResponse({ type: MessageResponseDto })
  logoutAll(@CurrentUser() user: RequestUser) {
    return this.authService.logoutAll(user);
  }

  @Get('me')
  @AllowWithoutMfa()
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get current authenticated user profile' })
  @ApiOkResponse({ type: ProfileDto })
  getProfile(@CurrentUser('id') userId: string) {
    return this.authService.getProfile(userId);
  }
}
