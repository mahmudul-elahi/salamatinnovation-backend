import { Injectable } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  OrderPaymentMethod,
  OrderPaymentState,
  OrderSource,
} from '@prisma/client';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import { DocumentLayoutService } from '../documents/document-layout.service.js';
import { EmailTemplatesService } from '../email-templates/email-templates.service.js';
import { decimal } from '../purchases/services/purchase-support.js';
import { ORDER_PLACED_EMAIL } from './order.mail.js';
import { orderMoney, type OrderRow } from './order-row.js';
import {
  ORDER_PAID_EVENT,
  ORDER_PLACED_EVENT,
  type OrderPaidEvent,
  type OrderPlacedEvent,
} from './orders.events.js';
import { OrderAccess } from './services/order-access.service.js';
import { OrdersService } from './services/orders.service.js';

/**
 * Tells the customer we have the order: at once for cash on delivery, with
 * the first payment otherwise.
 */
@Injectable()
export class OrderMailer {
  constructor(
    private readonly orders: OrdersService,
    private readonly access: OrderAccess,
    private readonly mail: MailService,
    private readonly templates: EmailTemplatesService,
    private readonly layout: DocumentLayoutService,
  ) {}

  @OnEvent(ORDER_PLACED_EVENT, { async: true, suppressErrors: true })
  async placed({ orderId }: OrderPlacedEvent): Promise<void> {
    const row = await this.orders.load(orderId);
    if (row.paymentMethod === OrderPaymentMethod.COD) await this.send(row);
  }

  @OnEvent(ORDER_PAID_EVENT, { async: true, suppressErrors: true })
  async paid({ orderId }: OrderPaidEvent): Promise<void> {
    const row = await this.orders.load(orderId);
    const paid = row.payments.filter(
      (p) =>
        p.status === OrderPaymentState.SUCCESSFUL &&
        p.gateway !== OrderPaymentMethod.COD,
    );
    if (row.paymentMethod !== OrderPaymentMethod.COD && paid.length === 1) {
      await this.send(row);
    }
  }

  private async send(row: OrderRow): Promise<void> {
    if (
      row.source !== OrderSource.STOREFRONT ||
      !row.email ||
      !(await this.mail.isConfigured())
    ) {
      return;
    }
    const { paid, due } = orderMoney(row);
    const format = await this.layout.formatter();
    await this.mail.send(
      row.email,
      await this.templates.render(ORDER_PLACED_EMAIL, {
        name: row.recipientName,
        number: row.number,
        total: format.money(decimal(row.grandTotal)),
        paid: format.money(paid),
        due: format.money(due),
        link: await this.access.page('successful', row),
      }),
    );
  }
}
