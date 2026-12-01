# Architecture & Technical Stack Rules

## Framework & Runtime
- **Framework**: NestJS v12+ configured as an ECMAScript Module (`"type": "module"`).
- **Import Rules**:
  - All local relative imports must end with `.js` extension (e.g., `import { AppModule } from './app.module.js'`).
  - Do not use CommonJS globals (`__dirname`, `__filename`, `require`). Use `import.meta.dirname` or `import.meta.url`.
- **Runtime**: Node.js 24+ / 26+.
- **Testing**: Vitest (`vitest`). Always use `vi.fn()`, `vi.spyOn()` instead of Jest globals. Unit specs go in `test/unit/` (never under `src/`); see Project Directory Structure.
- **Linting & Formatting**: Oxlint with `--type-aware` and Prettier.

## Project Directory Structure
- `src/common/`: Shared cross-cutting concerns. It never imports from `src/modules/`.
  - `constants/`: `permissions.constants.ts`, the permission catalog (see security-rbac.md). Roles are runtime data, so there are no role constants.
  - `authorization/`: `assertCanGrant()`, the no-privilege-escalation rule for role management.
  - `decorators/`: Custom decorators (`@CurrentUser()`, `@Public()`, `@RequirePermissions()`).
  - `types/`: Shared types such as `AuthenticatedUser` and `RequestUser`.
  - `filters/`: Global exception filters (`AllExceptionsFilter`).
  - `guards/`: Global and route security guards (`JwtAuthGuard`, `PermissionsGuard`).
  - `interceptors/`: Request/response interceptors (`LoggingInterceptor`, `TransformInterceptor`).
  - `pagination/`: Standard `PaginationDto`, `createPaginatedResult`, and `toOrderBy()`, which every list endpoint uses to check `sortBy` against the fields it allows.
- `src/config/`: `env.schema.ts` - Zod schema validating every environment variable; the only place defaults live. Inject `ConfigService<Env, true>` and read values with `config.get('KEY', { infer: true })`. Never read `process.env` in services.
- `src/database/`: Global database access via `PrismaModule` and `PrismaService`.
- `src/infrastructure/`: Low-level third-party infrastructure integrations:
  - `minio/`: S3-compatible object storage service for product images, documents, and attachments (`MinioService`, `MinioModule`). The bucket is private: store the object key on the record and return short-lived presigned links (`getPresignedUrl`), never public URLs. Uploads use `FileInterceptor` with a size limit, and file types are checked from the bytes, not the client's name or MIME type (see `employees/image-type.ts`).
  - `redis/`: `RedisService` (ioredis client with atomic helpers: `consume`, `increment`, `setIfAbsent`), `RedisThrottlerStorage`, and `RedisLockStore` (the `@nestjs/locks` store). Use `CACHE_MANAGER` for plain read-through caching.
  - `images/`: `squareWebp()` (sharp): decodes an upload, checks its real format and pixel count (decompression bombs), turns it upright, strips metadata (GPS) and produces square WebP sizes. Process every user-uploaded image through it before storing; never store the original.
  - `mail/`: Generic delivery only. `MailService.send(to, renderedMail, { sensitive })` enqueues on the BullMQ `mail` queue; `MailProcessor` delivers it via `MailTransportService`. Infrastructure knows no individual emails: each feature owns its templates (e.g. `modules/auth/mail/`), renders them, and escapes user input with `escapeHtml()`. Pass `sensitive: true` for mail that contains a secret (OTP, reset link).
- `src/modules/`: High-level domain and business feature modules (`auth/`, `users/`, `employees/`, `roles/`, `branches/`, `health/`, later `inventory/`, `sales/`).
  - Split large features into `controllers/`, `services/`, `dto/` (request DTOs and Swagger response DTOs), `strategies/`, `mail/` (the feature's email templates), `jobs/` (scheduled jobs).
  - `users/UsersService` owns user lookups and the auth-user cache; other modules look users up through it, not through `prisma.user`. Call `invalidateAuthCache(...userIds)` after changing a user's status, role, permissions, branch assignments, name or email.
  - `employees/` owns staff accounts: an employee is a user (sign-in, role, branches) plus an `Employee` HR profile (gender, employee status, joining date, base salary, department, designation, optional work shift). It is the only place that creates, edits or deletes user accounts. New employees get an emailed set-password link (a `PasswordService.createSetupToken()` token used with `POST /auth/reset-password`, frontend page `${APP_URL}/set-password?token=...`). Deleting an employee is a soft delete (`deletedAt`), so their history keeps pointing at them, and it can be restored; deactivating (`isActive: false`) blocks sign-in but keeps them listed. Every change is audited with `snapshotEmployee()` from `employee-row.ts`: add a field there when you add one to the employee. The lists an employee picks from live here too: departments, designations, employee statuses (label + unique code) and work shifts (name + `startTime`/`endTime` stored as TIME, exchanged as `HH:mm` wall-clock time at the branch; overnight allowed), each undeletable while in use.
  - `audit/` owns the audit log (global `AuditService`, `GET /audit-logs`). See "Audit Log" below.
  - `branches/` owns branches and per-request branch scoping (`BranchScope`, `BranchContextGuard`, `@RequireBranch()`, `@CurrentBranch()`); see security-rbac.md.
- `src/app.setup.ts`: HTTP pipeline (prefix, helmet, CORS, validation, Swagger) shared by `main.ts` and the e2e tests.
- Unit tests live in `test/unit/`, mirroring the `src/` tree (e.g. `src/modules/auth/services/token.service.ts` → `test/unit/modules/auth/services/token.service.spec.ts`); e2e tests (`*.e2e-spec.ts`) and shared helpers (`test/helpers/`) live in `test/`. Do not put spec files under `src/`.

## Audit Log (MANDATORY)
- Every service method that creates, updates, deletes or restores a record calls `AuditService.record()` inside the same transaction (pass the `tx`), with `before` and/or `after` snapshots of display values: names, codes and labels, not ids. The entry lists the fields that changed; an update that changed nothing is skipped. Add the record type to `AuditEntity` in `audit/audit.constants.ts`.
- Security events are recorded too, with the matching `AuditAction`: sign-ins and refused sign-ins (with the real reason, never shown to the caller), sign-outs, password and passkey events, links that grant access. Refused requests (403) are recorded through the `security.access_denied` event that `AllExceptionsFilter` emits (`common/events/security.events.ts`), so `common/` stays free of module imports.
- Never put passwords, password hashes, tokens or OTPs in audit snapshots.
- Fields only some people may see (salary) go in `sensitive: { field: 'permission:name' }`; they are stored in separate entries filtered by that permission.
- The actor, IP and user agent come from `RequestContext` (`common/context/request-context.ts`), set per request by middleware and the JWT strategy. Outside a request (jobs, seed) there is no actor; pass `actorId` explicitly when acting for a known user who is not signed in.
- Never update or delete audit entries in app code.

## Persistence & Database
- **Database**: PostgreSQL with ACID transactional guarantees.
- **ORM**: Prisma ORM (`@prisma/client` + `prisma` + `@prisma/adapter-pg`).
- **Configuration**: `prisma.config.ts` and `prisma/schema/` (`schema.prisma` for generator/datasource, `enums.prisma` for all enums, one `<domain>.prisma` per domain).
- **Migrations**: every schema change ships with a migration (`npm run db:migrate`). Never use `prisma db push` against shared databases; CI fails if migrations and schema drift apart.
- **Database Access in NestJS**:
  - Global `PrismaModule` and `PrismaService` extending `PrismaClient` with lifecycle hooks (`onModuleInit`, `onModuleDestroy`).
  - Inject `PrismaService` into any service: `constructor(private readonly prisma: PrismaService) {}`.
- **Entity & Modeling Guidelines**:
  - Use `Decimal` (`@db.Decimal(15, 4)`) for monetary, pricing, and stock quantity fields.
  - Every model should include audit fields: `id` (UUID / CUID / autoincrement), `createdAt`, `updatedAt`.
  - The app serves one company with several branches; there is no company table. Branch-scoped models (stock, sales, cash drawers, ...) carry a required, indexed `branchId` referencing `Branch`, and are queried through `BranchScope` (security-rbac.md).
  - Branches are deactivated (`isActive = false`), never deleted.

## Database Seeding Policy (MANDATORY)
- **Every Table Must Have a Seeder**: Whenever a new Prisma model/table is created or modified, a corresponding seeder function and realistic seed data MUST be added.
- **Idempotency**: All seeders must be idempotent (using `upsert` or check-before-insert with unique keys like `slug`, `code`, `email`, `sku`). Running the seed script repeatedly must never fail or create duplicates.
- **Modular Seeder Structure**:
  - Main entry point: `prisma/seed.ts` (triggered with `npm run db:seed` or `npx prisma db seed`).
  - Domain seeders reside in `prisma/seeds/` (e.g. `super-admin.seed.ts`, `roles.seed.ts`, `branches.seed.ts`, `org-units.seed.ts`, `employees.seed.ts`, `categories.seed.ts`, `products.seed.ts`).
  - Execution order must strictly respect foreign key constraints (e.g., Permissions -> Super admin -> Roles -> Branches -> Users -> Categories -> Products -> Stock -> Customers).
  - With `NODE_ENV=production` the seed only syncs the permission catalog and creates the super admin from `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` if none exists; demo roles, branches, users and other demo data are skipped.
  - Data the users manage at runtime (roles, users) is seeded create-if-missing only; re-seeding never overwrites it.
- **Realistic & Usable Seed Data**:
  - Seeders must provide real-world demo data: realistic SKUs, valid barcodes (EAN-13 / Code-128), decimal pricing, standard VAT/tax rates, and configured super admin/cashier credentials for immediate local testing.

## Asynchronous Queues & Caching
- **Job Queues**: BullMQ (`@nestjs/bullmq` + `bullmq` + `ioredis`).
  - Heavy tasks (PDF invoice generation, Excel exports, bulk inventory recalculations, email delivery) must run through BullMQ worker queues rather than blocking synchronous HTTP request cycles.
- **Caching**: `@nestjs/cache-manager` with Redis.
  - Cache frequently queried read-only or low-mutation data (e.g. product catalogs, price lists, tax rules, branch configs).
- **Domain Events**: Use `@nestjs/event-emitter` to decouple domain side-effects (e.g., when a sale completes, emit `sale.completed` to trigger stock deduction and loyalty point updates).
- **Scheduled Jobs**: `@nestjs/schedule` `@Cron()` methods on a provider in the feature's `jobs/` folder (e.g. `auth/jobs/session-cleanup.job.ts`). Every scheduled job also gets `@OnOneInstance({ key: '<feature>:<job>' })` from `@nestjs/locks`, so it runs on one instance when the API is scaled out. Locks are stored in Redis by `RedisLockStore`; for ad-hoc critical sections use `Locks.withLock(key, fn)`. Keep work off the request path when it does not need to be there.

## Infrastructure & Local Container Services
The application integrates with containerized external dependencies (PostgreSQL, Redis, MinIO).

### MinIO Object Storage Setup
MinIO provides high-performance, S3-compatible object storage for file uploads, invoices, barcodes, and attachments.

- **Ports**:
  - S3 API: `9000` (`http://localhost:9000`)
  - Web Console UI: `9001` (`http://localhost:9001`)
- **Credentials**:
  - Root User / Access Key: `minioadmin` (`MINIO_ACCESS_KEY`)
  - Root Password / Secret Key: `minioadmin` (`MINIO_SECRET_KEY`)
  - Bucket: `salamat-pos-erp` (`MINIO_BUCKET_NAME`, auto-created on application startup)

#### Launch Container via Docker
```bash
docker run -d \
  --name salamat-minio \
  --restart unless-stopped \
  --user root \
  -p 9000:9000 \
  -p 9001:9001 \
  -e MINIO_ROOT_USER=minioadmin \
  -e MINIO_ROOT_PASSWORD=minioadmin \
  -v minio_data:/data \
  alpine/minio:latest-release server /data --console-address ":9001"
```

#### Docker Compose Reference
```yaml
services:
  minio:
    image: alpine/minio:latest-release
    container_name: salamat-minio
    restart: unless-stopped
    user: root # the image does not create /data for its own "minio" user
    ports:
      - "9000:9000"
      - "9001:9001"
    environment:
      MINIO_ROOT_USER: minioadmin
      MINIO_ROOT_PASSWORD: minioadmin
    volumes:
      - minio_data:/data
    command: server /data --console-address ":9001"

volumes:
  minio_data:
    driver: local
```
