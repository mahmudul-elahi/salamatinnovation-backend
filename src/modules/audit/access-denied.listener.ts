import { Injectable, Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { AuditAction } from '@prisma/client';
import { RequestContext } from '../../common/context/request-context.js';
import {
  ACCESS_DENIED_EVENT,
  type AccessDeniedEvent,
} from '../../common/events/security.events.js';
import { AuditEntity } from './audit.constants.js';
import { AuditService } from './audit.service.js';

/**
 * Records refused requests (HTTP 403) of signed-in users: someone trying an
 * action, branch or record beyond their access. Anonymous requests are
 * answered with 401 before they get this far.
 */
@Injectable()
export class AccessDeniedListener {
  private readonly logger = new Logger(AccessDeniedListener.name);

  constructor(private readonly audit: AuditService) {}

  // Runs synchronously inside the request, so RequestContext still knows
  // the actor; the write itself finishes in the background.
  @OnEvent(ACCESS_DENIED_EVENT)
  handle(event: AccessDeniedEvent): void {
    if (!RequestContext.current()?.actorId) return;
    this.audit
      .record({
        entityType: AuditEntity.Request,
        entityId: null,
        entityLabel: `${event.method} ${event.path}`,
        action: AuditAction.ACCESS_DENIED,
        after: { reason: event.reason },
      })
      .catch((err: Error) =>
        this.logger.error(
          `[AUDIT] Could not record access denied: ${err.message}`,
        ),
      );
  }
}
