import { applyDecorators } from '@nestjs/common';
import { Idempotent, type IdempotentOptions } from '@nestjs/idempotency';
import {
  ApiConflictResponse,
  ApiHeader,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';

export const IDEMPOTENCY_HEADER = 'Idempotency-Key';

/**
 * Makes a route safe to retry: calls with the same `Idempotency-Key` header
 * (per signed-in user) run the handler once, and retries within 24 hours get
 * the stored result. Use it on every route that creates something or moves
 * money; payment, sale and return routes pass `{ required: true }`.
 * Documents the header and its errors in Swagger.
 */
export const IdempotentRoute = (options: IdempotentOptions = {}) =>
  applyDecorators(
    Idempotent(options),
    ApiHeader({
      name: IDEMPOTENCY_HEADER,
      required: options.required ?? false,
      description:
        'A unique value per action (e.g. a UUID made when the form opens). Send the same value when retrying: the action runs once and every retry gets its result. 1-255 printable ASCII characters.',
    }),
    ApiConflictResponse({
      description:
        'IDEMPOTENCY_KEY_IN_USE: a request with this key is still running; retry after Retry-After seconds.',
    }),
    ApiUnprocessableEntityResponse({
      description:
        'IDEMPOTENCY_KEY_REUSED: this key was already used for a different request.',
    }),
  );
