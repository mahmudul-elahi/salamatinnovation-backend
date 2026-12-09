import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { ApiClientsService } from './api-clients.service.js';
import { IntegrationsHubService } from './integrations-hub.service.js';
import {
  ApiClientsController,
  ClientTokenController,
  IntegrationsController,
  WebhookEndpointsController,
} from './integrations.controllers.js';
import { WebhookDispatcher } from './webhook-dispatcher.service.js';
import { WebhookEndpointsService } from './webhook-endpoints.service.js';
import { WebhookSender } from './webhook-sender.js';
import { WEBHOOKS_QUEUE } from './webhooks.queue.js';

/**
 * Step 31: the integrations hub, API keys for outside systems, and signed
 * webhooks out of the audit log's outbox.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: WEBHOOKS_QUEUE }),
    AuthModule,
    AccountsModule,
    UsersModule,
  ],
  controllers: [
    IntegrationsController,
    ApiClientsController,
    ClientTokenController,
    WebhookEndpointsController,
  ],
  providers: [
    IntegrationsHubService,
    ApiClientsService,
    WebhookEndpointsService,
    WebhookDispatcher,
    WebhookSender,
  ],
  exports: [WebhookDispatcher],
})
export class IntegrationsModule {}
