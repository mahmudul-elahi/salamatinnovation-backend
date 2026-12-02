import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Patch,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { SECURITY_SETTINGS } from './definitions/security.settings.js';
import {
  SecuritySettingsDto,
  UpdateSecuritySettingsDto,
} from './dto/security-settings.dto.js';
import { SettingsService } from './settings.service.js';

/** Company settings, one route pair per group (step 07 adds the rest). */
@ApiTags('Settings')
@ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('security')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Sign-in rules: required two-step sign-in, idle timeout',
  })
  @ApiOkResponse({ type: SecuritySettingsDto })
  getSecurity() {
    return this.settings.view(SECURITY_SETTINGS);
  }

  @Patch('security')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change the sign-in rules',
    description:
      'Takes effect within 30 seconds on every server. Turning on required two-step sign-in does not sign anyone out: people without it can only set it up until they do. Only a session that passed two-step sign-in itself can turn it on. The idle timeout ends sessions with no request for that long.',
  })
  @ApiOkResponse({ type: SecuritySettingsDto })
  @ApiBadRequestResponse({
    description:
      'Turning on required two-step sign-in from a session without it.',
  })
  updateSecurity(
    @CurrentUser() actor: RequestUser,
    @Body() dto: UpdateSecuritySettingsDto,
  ) {
    // Otherwise the person turning it on would lock themselves out of every
    // screen, this one included, until they set it up.
    if (dto.mfaRequired === true && !actor.mfa) {
      throw new BadRequestException(
        'Set up two-step sign-in for yourself first (or sign in with a passkey), then require it for everyone.',
      );
    }
    return this.settings.update(
      SECURITY_SETTINGS,
      dto as Record<string, unknown>,
      actor.id,
    );
  }
}
