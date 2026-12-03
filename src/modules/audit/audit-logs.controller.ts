import { Controller, Get, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { AuditService } from './audit.service.js';
import { AuditLogListDto, AuditLogQueryDto } from './dto/audit-log.dto.js';

@ApiTags('Audit Log')
@ApiBearerAuth()
@Controller('audit-logs')
export class AuditLogsController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  @RequirePermissions('audit_logs:read')
  @ApiOperation({
    summary: 'Who did what, and when',
    description:
      'Every create, change, delete and restore across the app, plus security events (sign-ins, password changes and resets, passkeys, two-step sign-in, set-password links), newest first. `search` finds text in the record name, in who acted (name or email) or in the IP address. Entries holding sensitive values (salaries, NID/TIN, documents) need the matching permission.',
  })
  @ApiOkResponse({ type: AuditLogListDto })
  list(@CurrentUser() viewer: RequestUser, @Query() query: AuditLogQueryDto) {
    return this.audit.list(
      viewer,
      {
        entityType: query.entityType,
        entityId: query.entityId,
        action: query.action,
        actorId: query.actorId,
        search: query.search,
        from: query.from ? new Date(query.from) : undefined,
        to: query.to ? new Date(query.to) : undefined,
      },
      query.page,
      query.limit,
    );
  }
}
