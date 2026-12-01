import { Global, Module } from '@nestjs/common';
import { AccessDeniedListener } from './access-denied.listener.js';
import { AuditLogsController } from './audit-logs.controller.js';
import { AuditService } from './audit.service.js';

/** Global: every module records its changes through AuditService. */
@Global()
@Module({
  controllers: [AuditLogsController],
  providers: [AuditService, AccessDeniedListener],
  exports: [AuditService],
})
export class AuditModule {}
