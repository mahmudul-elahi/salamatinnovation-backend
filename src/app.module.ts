import { Module } from '@nestjs/common';
import { ConditionalModule, ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { BullModule } from '@nestjs/bullmq';
import { CacheModule } from '@nestjs/cache-manager';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { IdempotencyModule } from '@nestjs/idempotency';
import { LocksModule } from '@nestjs/locks';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { createKeyv } from '@keyv/redis';
import { validateEnv, type Env } from './config/env.schema.js';
import { ObserveModule } from './observe.js';
import { runsWorkers, WorkersModule } from './workers.module.js';
import { PrismaModule } from './database/prisma.module.js';
import { RedisModule } from './infrastructure/redis/redis.module.js';
import { RedisThrottlerStorage } from './infrastructure/redis/redis-throttler.storage.js';
import { AppStorageModule } from './infrastructure/storage/app-storage.module.js';
import { ScannerModule } from './infrastructure/scanner/scanner.module.js';
import { DocumentsRenderingModule } from './infrastructure/documents/documents-rendering.module.js';
import { RealtimeModule } from './infrastructure/realtime/realtime.module.js';
import { CryptoModule } from './infrastructure/crypto/crypto.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { MfaEnrollmentGuard } from './modules/auth/guards/mfa-enrollment.guard.js';
import { MailModule } from './infrastructure/mail/mail.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { UsersModule } from './modules/users/users.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { BranchesModule } from './modules/branches/branches.module.js';
import { RolesModule } from './modules/roles/roles.module.js';
import { EmployeesModule } from './modules/employees/employees.module.js';
import { AccountsModule } from './modules/accounts/accounts.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { DocumentSequencesModule } from './modules/document-sequences/document-sequences.module.js';
import { LookupsModule } from './modules/lookups/lookups.module.js';
import { PaymentCorrectionsModule } from './modules/payment-corrections/payment-corrections.module.js';
import { PaymentMethodsModule } from './modules/payment-methods/payment-methods.module.js';
import { PoliciesModule } from './modules/policies/policies.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { DocumentsModule } from './modules/documents/documents.module.js';
import { EmailTemplatesModule } from './modules/email-templates/email-templates.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { RealtimeGatewayModule } from './modules/realtime/realtime-gateway.module.js';
import { GeoModule } from './modules/geo/geo.module.js';
import { ContactsModule } from './modules/contacts/contacts.module.js';
import { PartnersModule } from './modules/partners/partners.module.js';
import { CatalogModule } from './modules/catalog/catalog.module.js';
import { ProductContentModule } from './modules/product-content/product-content.module.js';
import { InventoryModule } from './modules/inventory/inventory.module.js';
import { AccountingModule } from './modules/accounting/accounting.module.js';
import { AttendanceModule } from './modules/attendance/attendance.module.js';
import { AssetsModule } from './modules/assets/assets.module.js';
import { CommunicationsModule } from './modules/communications/communications.module.js';
import { PayrollModule } from './modules/payroll/payroll.module.js';
import { LeaveModule } from './modules/leave/leave.module.js';
import { ClosingModule } from './modules/closing/closing.module.js';
import { DashboardModule } from './modules/dashboard/dashboard.module.js';
import { FinanceModule } from './modules/finance/finance.module.js';
import { PreOwnedModule } from './modules/pre-owned/pre-owned.module.js';
import { PromotionsModule } from './modules/promotions/promotions.module.js';
import { OrdersModule } from './modules/orders/orders.module.js';
import { PurchasesModule } from './modules/purchases/purchases.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { AfterSalesModule } from './modules/after-sales/after-sales.module.js';
import { SalesModule } from './modules/sales/sales.module.js';
import { CouriersModule } from './modules/couriers/couriers.module.js';
import { ChatModule } from './modules/chat/chat.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { CmsModule } from './modules/cms/cms.module.js';
import { DeliveryModule } from './modules/delivery/delivery.module.js';
import { TelesalesModule } from './modules/telesales/telesales.module.js';
import { StorefrontModule } from './modules/storefront/storefront.module.js';
import { BranchContextGuard } from './modules/branches/branch-context.guard.js';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard.js';
import { PermissionsGuard } from './common/guards/permissions.guard.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor.js';
import { TransformInterceptor } from './common/interceptors/transform.interceptor.js';

const redisConnection = (config: ConfigService<Env, true>) => ({
  host: config.get('REDIS_HOST', { infer: true }),
  port: config.get('REDIS_PORT', { infer: true }),
  password: config.get('REDIS_PASSWORD', { infer: true }),
});

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      validate: validateEnv,
    }),

    // First of the global modules, so it shuts down last and still sends what
    // the others record while they stop. Off until both keys are set.
    ObserveModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const appKey = config.get('OBSERVE_APP_KEY', { infer: true });
        const appSecret = config.get('OBSERVE_APP_SECRET', { infer: true });
        return {
          enabled: Boolean(appKey && appSecret),
          appKey: appKey ?? '',
          appSecret: appSecret ?? '',
          serviceId: config.get('OBSERVE_SERVICE_ID', { infer: true }),
          http: {
            getUserId: (req: { user?: { id?: string } }) => req.user?.id ?? '',
          },
        };
      },
    }),

    PrismaModule,
    CryptoModule,
    SettingsModule,
    RedisModule,
    AppStorageModule,
    ScannerModule,
    DocumentsRenderingModule,
    RealtimeModule,
    MailModule,

    ThrottlerModule.forRootAsync({
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: 100 }],
        storage,
      }),
    }),

    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        connection: redisConnection(config),
        prefix: 'app:bull',
      }),
    }),

    CacheModule.registerAsync({
      isGlobal: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const { host, port, password } = redisConnection(config);
        const auth = password ? `:${encodeURIComponent(password)}@` : '';
        return {
          stores: [
            createKeyv(`redis://${auth}${host}:${port}`, {
              namespace: 'app:cache',
            }),
          ],
          ttl: config.get('CACHE_TTL', { infer: true }),
        };
      },
    }),

    // Idempotency-Key support (`@Idempotent()`), records in Redis
    // (RedisIdempotencyStore), so a retry on any instance gets the first
    // attempt's result. Keys are per signed-in user or storefront customer.
    IdempotencyModule.forRoot({
      scope: {
        http: (req: { user?: { id?: string }; customer?: { id: string } }) =>
          req.user?.id ?? req.customer?.id,
      },
    }),

    // Queue processors, unless this process is the HTTP-only API.
    ConditionalModule.registerWhen(WorkersModule, runsWorkers),

    // In-process domain events (e.g. security.access_denied -> audit log).
    EventEmitterModule.forRoot(),

    // Scheduled jobs; add @OnOneInstance() so a job runs on one instance only.
    ScheduleModule.forRoot(),
    // Locks live in Redis (RedisLockStore), shared by every instance.
    LocksModule.forRoot(),

    FilesModule,
    DocumentsModule,
    EmailTemplatesModule,
    NotificationsModule,
    RealtimeGatewayModule,
    UsersModule,
    AuthModule,
    AuditModule,
    RolesModule,
    EmployeesModule,
    AccountsModule,
    BranchesModule,
    LookupsModule,
    DocumentSequencesModule,
    PaymentMethodsModule,
    PoliciesModule,
    GeoModule,
    ContactsModule,
    PartnersModule,
    CatalogModule,
    ProductContentModule,
    InventoryModule,
    AccountingModule,
    FinanceModule,
    PurchasesModule,
    PromotionsModule,
    PreOwnedModule,
    SalesModule,
    AfterSalesModule,
    OrdersModule,
    CouriersModule,
    ChatModule,
    IntegrationsModule,
    TelesalesModule,
    DeliveryModule,
    CmsModule,
    StorefrontModule,
    ReportsModule,
    DashboardModule,
    ClosingModule,
    PaymentCorrectionsModule,
    AttendanceModule,
    CommunicationsModule,
    LeaveModule,
    AssetsModule,
    PayrollModule,
    HealthModule,
  ],
  providers: [
    // Global guards run in this order.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // Before permission checks, so a session that still has to set up
    // two-step sign-in gets MFA_ENROLLMENT_REQUIRED, not a missing permission.
    { provide: APP_GUARD, useClass: MfaEnrollmentGuard },
    { provide: APP_GUARD, useClass: PermissionsGuard },
    { provide: APP_GUARD, useClass: BranchContextGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: LoggingInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TransformInterceptor },
  ],
})
export class AppModule {}
