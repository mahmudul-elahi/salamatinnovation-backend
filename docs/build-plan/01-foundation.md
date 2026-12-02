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
| Docker compose, CI with unit and e2e jobs | `docker-compose.yml`, `.github/` |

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

## Follow-ups (do before step 15)
- [ ] Install `@nestjs/idempotency`. Payment, sale and return endpoints need idempotency keys.
- [ ] Register `ObserveModule` for production telemetry (see `AGENTS.md`).
- [ ] Add a `Dockerfile` for the API and a separate worker entry point (`src/worker.ts`) that runs only BullMQ processors.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] ⭐ Publish the OpenAPI document as a CI artifact and generate the frontend's API types from it (`openapi-typescript` or `orval`). The frontend already hand-writes `src/types/api/*` for 64 endpoints, and every new step adds more; generated types catch drift at build time instead of in production. (Step 30 planned this for go-live; it is needed now.)

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (1)

- [x] `GET /up` (health) → GET /api/health

### Tables (3)

- [ ] `cache`
- [ ] `cache_locks`
- [ ] `job_batches`
