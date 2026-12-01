/**
 * Emitted (with @nestjs/event-emitter) whenever a request is refused with
 * HTTP 403. The audit module records it for signed-in users.
 */
export const ACCESS_DENIED_EVENT = 'security.access_denied';

export interface AccessDeniedEvent {
  method: string;
  path: string;
  reason: string;
}
