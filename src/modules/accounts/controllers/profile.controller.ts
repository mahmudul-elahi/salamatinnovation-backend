import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import { ProfileDto } from '../../auth/dto/auth-response.dto.js';
import {
  TimeZoneDto,
  UpdateOwnProfileDto,
  UpdateTimezoneDto,
} from '../dto/profile.dto.js';
import { ProfileService } from '../services/profile.service.js';

/** Your own profile; read it with GET /auth/me. */
@ApiTags('Profile')
@ApiBearerAuth()
@Controller()
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Patch('me')
  @ApiOperation({
    summary: 'Edit your own name, email, phone or title',
    description:
      'Needs no permission. Send only what changes; null clears phone or title. A new email becomes your sign-in email. Returns your profile as GET /auth/me does.',
  })
  @ApiOkResponse({ type: ProfileDto })
  @ApiConflictResponse({ description: 'The email is already used.' })
  update(@CurrentUser() actor: RequestUser, @Body() dto: UpdateOwnProfileDto) {
    return this.profile.update(actor, dto);
  }

  @Patch('me/timezone')
  @ApiOperation({
    summary: 'Choose the time zone you read dates in',
    description:
      'Needs no permission. The API keeps sending UTC; clients convert with the timezone from GET /auth/me.',
  })
  @ApiOkResponse({ type: ProfileDto })
  setTimezone(
    @CurrentUser() actor: RequestUser,
    @Body() dto: UpdateTimezoneDto,
  ) {
    return this.profile.setTimezone(actor, dto.timezone);
  }

  @Get('timezones')
  @ApiOperation({ summary: 'Time zones to choose from' })
  @ApiOkResponse({ type: [TimeZoneDto] })
  timezones() {
    return this.profile.timezones();
  }
}
