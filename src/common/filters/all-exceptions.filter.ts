import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import {
  ACCESS_DENIED_EVENT,
  type AccessDeniedEvent,
} from '../events/security.events.js';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  constructor(private readonly events: EventEmitter2) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';
    // A machine-readable reason some errors carry, e.g. MFA_ENROLLMENT_REQUIRED
    // or IDEMPOTENCY_KEY_REUSED, so clients need not parse the message.
    let code: string | undefined;
    // Fields an error with a code adds for the client, e.g. the `existing`
    // contact of PHONE_EXISTS or the `missing` columns of MISSING_COLUMNS.
    let extra: Record<string, unknown> = {};

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (
        typeof exceptionResponse === 'object' &&
        exceptionResponse !== null
      ) {
        const resObj = exceptionResponse as Record<string, unknown>;
        message =
          (resObj.message as string | string[]) ||
          (resObj.error as string) ||
          exception.message;
        if (typeof resObj.code === 'string') {
          code = resObj.code;
          const {
            message: _m,
            error: _e,
            statusCode: _s,
            code: _c,
            ...rest
          } = resObj;
          extra = rest;
        }
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      switch (exception.code) {
        case 'P2002': {
          status = HttpStatus.CONFLICT;
          const targetMeta = exception.meta?.target;
          const target = Array.isArray(targetMeta)
            ? targetMeta.join(', ')
            : (targetMeta as string) || 'field';
          message = `A record with this ${target} already exists.`;
          break;
        }
        case 'P2025': {
          status = HttpStatus.NOT_FOUND;
          message = 'Record not found.';
          break;
        }
        case 'P2003': {
          status = HttpStatus.BAD_REQUEST;
          const field = (exception.meta?.field_name as string) || 'relation';
          message = `Foreign key constraint failed on ${field}.`;
          break;
        }
        case 'P2014': {
          status = HttpStatus.BAD_REQUEST;
          message =
            'The change you are trying to make would violate a required relationship.';
          break;
        }
        default: {
          status = HttpStatus.INTERNAL_SERVER_ERROR;
          message = 'Internal server error';
          break;
        }
      }
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      status = HttpStatus.BAD_REQUEST;
      message = 'Invalid data provided for database operation.';
    }
    // Any other error keeps the generic 500 message: internal details are
    // logged below, never sent to the client.

    const errorPayload = {
      ...extra,
      success: false,
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      message,
      ...(code && { code }),
    };

    if (status >= 500) {
      const detail =
        exception instanceof Error ? exception.message : String(exception);
      this.logger.error(
        `[HTTP] ${request.method} ${hideTokens(request.url)} - Status ${status} - Error: ${detail}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    } else {
      this.logger.warn(
        `[HTTP] ${request.method} ${hideTokens(request.url)} - Status ${status} - Message: ${JSON.stringify(message)}`,
      );
    }

    if (status === HttpStatus.FORBIDDEN) {
      const event: AccessDeniedEvent = {
        method: request.method,
        path: hideTokens(request.originalUrl).slice(0, 500),
        reason: Array.isArray(message) ? message.join('; ') : message,
      };
      this.events.emit(ACCESS_DENIED_EVENT, event);
    }

    response.status(status).json(errorPayload);
  }
}

/** Webhook secrets and order links carry a `?token=`. */
export const hideTokens = (url: string) =>
  url.replace(/([?&]token=)[^&#]*/gi, '$1***');
