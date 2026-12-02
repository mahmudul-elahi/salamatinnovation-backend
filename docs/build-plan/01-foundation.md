# Step 01: Project foundation

**Status:** ✅ Done · **Depends on:** —

## Goal
A NestJS app that starts, checks its settings, talks to PostgreSQL, Redis and MinIO, sends email through a queue, runs scheduled jobs safely across instances, and answers in one response format.

## What exists
| Piece | Where |
|---|---|
| HTTP pipeline: `/api` prefix, helmet, CORS, validation, Swagger `/api/docs` | `src/main.ts`, `src/app.setup.ts` |
| Settings checked with Zod at startup | `src/config/env.schema.ts` |
| Prisma 7 on PostgreSQL, multi-file schema, seeds | `src/database/`, `prisma/` |
| Redis (cache, rate-limit storage, Lua helpers, lock store) | `src/infrastructure/redis/` |
| Email: `MailService` → BullMQ `mail` queue → SMTP | `src/infrastructure/mail/` |
| MinIO client, sharp image processing | `src/infrastructure/minio/`, `src/infrastructure/images/` |
| Response wrapper, error filter, request logging, request context | `src/common/` |
| Pagination DTO, sort allow-list | `src/common/pagination/` |
| Health checks (DB, Redis, storage) | `src/modules/health/` (Laravel `GET /up`) |
| Scheduled jobs on one instance (`@OnOneInstance`) | `@nestjs/locks` + Redis lock store |
| Docker compose (local services), CI with unit, e2e and image jobs | `docker-compose.yml`, `.github/` |
| Idempotency keys: `@IdempotentRoute()` + Redis store (passes the package's contract suite) | `@nestjs/idempotency`, `src/infrastructure/redis/redis-idempotency.store.ts`, `src/common/decorators/idempotent-route.decorator.ts` |
| API and worker as separate processes (`APP_ROLE`, `node dist/worker.js`), processors in `WorkersModule` | `src/worker.ts`, `src/workers.module.ts` |
| Image for API/worker and for migrations | `Dockerfile`, `.dockerignore` |
| Production telemetry, off until its keys are set | `@nestjs/observe`, `src/observe.ts` |
| OpenAPI document as a file and a CI artifact (`openapi`) | `src/openapi-export.ts`, `npm run openapi:export` |

## Laravel equivalents
| Laravel | NestJS |
|---|---|
| `bootstrap/app.php` middleware pipeline | `app.setup.ts` + global guards/interceptors in `app.module.ts` |
| `ReplaceCdnUrl` middleware (rewrites storage URLs to CDN in every response) | Not needed: step 08 gives out signed/CDN URLs from `FilesService` |
| `app/Helpers/Global/ResponseHelper.php` (`successResponse`, `errorResponse`) | `TransformInterceptor`, `AllExceptionsFilter` |
| `GeneralException`, `AuthorizeException`, `OrderValidationException` | Nest HTTP exceptions (`BadRequestException`, `ForbiddenException`, `ConflictException`…) |
| `queue:work --stop-when-empty` run from the scheduler every minute | BullMQ workers that run all the time |
| `cache`, `cache_locks`, `job_batches` tables | Redis |
| `app/Helpers/Traits/DateRangeHelper.php` (`today`, `this_week`, `this_month`… ranges) | Port as `common/date-range.ts` in step 20, in the branch's time zone |

## Follow-ups
- [x] `@nestjs/idempotency` with a Redis store (`RedisIdempotencyStore`, tested with the official contract suite, concurrency included). `@IdempotentRoute()` is on `POST /api/users`; payment, sale and return routes must use `@IdempotentRoute({ required: true })` (steps 15–19, 25).
- [x] `ObserveModule` registered first among the global modules, with `ObserveInstrument` in `main.ts` and `worker.ts`. It stays off until `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` are set. **Owner action:** run `npx @nestjs/observe link` (approve with your Observe account; free up to 300,000 events a month) and put the two keys in the server's environment.
- [x] `Dockerfile` (targets `api` and `migrate`) and `src/worker.ts`: `APP_ROLE=api` serves HTTP only, `node dist/worker.js` runs the queue processors and scheduled jobs; `all` (default) keeps one process for development and the current server. CI builds both image targets. Not built locally (no Docker access on the dev machine): the CI job is the check.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] ⭐ The OpenAPI document is published as the `openapi` CI artifact and by `npm run openapi:export`. **Frontend action:** generate `src/types/api/*` from it (`openapi-typescript` or `orval`) instead of writing them by hand, so drift fails the frontend build.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (1)

- [x] `GET /up` (health) → GET /api/health

### Tables (3)

- [x] `cache` → replaced by Redis (`CacheModule` with `@keyv/redis`)
- [x] `cache_locks` → replaced by Redis locks (`RedisLockStore`, `@nestjs/locks`)
- [x] `job_batches` → replaced by BullMQ (jobs and their state live in Redis; batches become BullMQ flows where a step needs them, e.g. payroll in step 24)
