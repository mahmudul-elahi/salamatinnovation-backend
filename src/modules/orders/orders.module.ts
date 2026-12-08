import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { ContactsModule } from '../contacts/contacts.module.js';
import { EmailTemplatesModule } from '../email-templates/email-templates.module.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PromotionsModule } from '../promotions/promotions.module.js';
import { SalesModule } from '../sales/sales.module.js';
import { BkashGateway } from './gateways/bkash.gateway.js';
import { SslCommerzGateway } from './gateways/sslcommerz.gateway.js';
import { ORDER_PLACED_EMAIL } from './order.mail.js';
import { OrderMailer } from './order-mailer.js';
import {
  ContactOrdersController,
  OrderConfirmationOptionsController,
  OrderConfirmationsController,
  OrdersController,
  WebhooksController,
} from './orders.controllers.js';
import { WEBHOOK_QUEUE } from './orders.events.js';
import { OrdersLinks } from './orders.links.js';
import { Carts } from './services/carts.service.js';
import { OrderAccess } from './services/order-access.service.js';
import { OrderApproval } from './services/order-approval.service.js';
import { OrderCatalog } from './services/order-catalog.service.js';
import { OrderConfirmations } from './services/order-confirmations.service.js';
import { OrderContacts } from './services/order-contacts.service.js';
import { OrderInvoice } from './services/order-invoice.service.js';
import { OrderPayments } from './services/order-payments.service.js';
import { OrderWebhooks } from './services/order-webhooks.service.js';
import { OrdersService } from './services/orders.service.js';
import { UnpaidOrdersJob } from './unpaid-orders.job.js';

/**
 * Online and phone orders, their payments, and turning them into sales
 * (step 25). The storefront module takes the orders.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: WEBHOOK_QUEUE }),
    EmailTemplatesModule.forFeature([ORDER_PLACED_EMAIL]),
    AccountingModule,
    CatalogModule,
    ContactsModule,
    InventoryModule,
    PromotionsModule,
    SalesModule,
  ],
  controllers: [
    OrdersController,
    WebhooksController,
    OrderConfirmationsController,
    OrderConfirmationOptionsController,
    ContactOrdersController,
  ],
  providers: [
    OrdersService,
    OrderCatalog,
    OrderContacts,
    OrderApproval,
    OrderPayments,
    OrderConfirmations,
    OrderInvoice,
    OrderAccess,
    OrderWebhooks,
    OrderMailer,
    OrdersLinks,
    Carts,
    SslCommerzGateway,
    BkashGateway,
    UnpaidOrdersJob,
  ],
  exports: [
    OrdersService,
    OrderCatalog,
    OrderContacts,
    OrderPayments,
    OrderInvoice,
    OrderAccess,
    OrderWebhooks,
    Carts,
  ],
})
export class OrdersModule {}
