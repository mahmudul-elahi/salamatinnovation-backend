import { Injectable } from '@nestjs/common';
import {
  ChatChannel,
  CourierProvider,
  OrderPaymentMethod,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { CHAT_SETTINGS } from '../settings/definitions/chat.settings.js';
import {
  COURIERS_SETTINGS,
  SMS_SETTINGS,
} from '../settings/definitions/delivery.settings.js';
import {
  EMAIL_SETTINGS,
  hasSmtp,
} from '../settings/definitions/email.settings.js';
import { ORDERS_SETTINGS } from '../settings/definitions/orders.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import type {
  IntegrationCategory,
  IntegrationDto,
  IntegrationStatus,
} from './integrations.dto.js';

type Value = string | null | undefined | boolean;

interface Check {
  key: string;
  name: string;
  category: IntegrationCategory;
  settingsPath: string;
  /** What must be filled in, by its label. */
  required: Record<string, Value>;
  accountName: string | null;
  /** Set up but worth a look, e.g. sandbox mode. */
  warning?: string | null;
  lastActivityAt?: Date | null;
}

/**
 * One list of the outside services the app talks to, worked out from their
 * settings and recent traffic. Nothing here calls the services.
 */
@Injectable()
export class IntegrationsHubService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async list(): Promise<IntegrationDto[]> {
    const [chat, couriers, orders, sms, email, activity] = await Promise.all([
      this.settings.get(CHAT_SETTINGS),
      this.settings.get(COURIERS_SETTINGS),
      this.settings.get(ORDERS_SETTINGS),
      this.settings.get(SMS_SETTINGS),
      this.settings.get(EMAIL_SETTINGS),
      this.activity(),
    ]);
    const sandbox = (on: boolean) => (on ? 'Sandbox mode is on' : null);

    const checks: Check[] = [
      {
        key: 'whatsapp',
        name: 'WhatsApp',
        category: 'CHAT',
        settingsPath: '/settings/chat',
        required: {
          'phone number ID': chat.whatsappPhoneNumberId,
          'access token': chat.whatsappAccessToken,
          'app secret': chat.whatsappAppSecret,
          'webhook verify token': chat.webhookVerifyToken,
        },
        accountName: chat.whatsappPhoneNumberId,
        warning: chat.whatsappBusinessAccountId
          ? null
          : 'No business account ID: templates cannot be synced',
        lastActivityAt: activity.chat.get(ChatChannel.WHATSAPP),
      },
      {
        key: 'messenger',
        name: 'Messenger',
        category: 'CHAT',
        settingsPath: '/settings/chat',
        required: {
          'page ID': chat.messengerPageId,
          'page access token': chat.messengerPageAccessToken,
          'app secret': chat.messengerAppSecret,
          'webhook verify token': chat.webhookVerifyToken,
        },
        accountName: chat.messengerPageId,
        lastActivityAt: activity.chat.get(ChatChannel.MESSENGER),
      },
      {
        key: 'instagram',
        name: 'Instagram',
        category: 'CHAT',
        settingsPath: '/settings/chat',
        required: {
          'account ID': chat.instagramAccountId,
          'access token': chat.instagramAccessToken,
          'app secret': chat.instagramAppSecret,
          'webhook verify token': chat.webhookVerifyToken,
        },
        accountName: chat.instagramAccountId,
        lastActivityAt: activity.chat.get(ChatChannel.INSTAGRAM),
      },
      {
        key: 'pathao',
        name: 'Pathao',
        category: 'COURIER',
        settingsPath: '/settings/couriers',
        required: {
          'client ID': couriers.pathaoClientId,
          'client secret': couriers.pathaoClientSecret,
          username: couriers.pathaoUsername,
          password: couriers.pathaoPassword,
        },
        accountName: couriers.pathaoUsername,
        warning:
          sandbox(couriers.pathaoSandbox) ??
          (couriers.pathaoWebhookSecret
            ? null
            : 'No webhook secret: parcel updates are not received'),
        lastActivityAt: activity.couriers.get(CourierProvider.PATHAO),
      },
      {
        key: 'steadfast',
        name: 'Steadfast',
        category: 'COURIER',
        settingsPath: '/settings/couriers',
        required: {
          'API key': couriers.steadfastApiKey,
          'secret key': couriers.steadfastSecretKey,
        },
        accountName: null,
        warning: couriers.steadfastWebhookToken
          ? null
          : 'No webhook token: parcel updates are not received',
        lastActivityAt: activity.couriers.get(CourierProvider.STEADFAST),
      },
      {
        key: 'redx',
        name: 'RedX',
        category: 'COURIER',
        settingsPath: '/settings/couriers',
        required: { 'access token': couriers.redxAccessToken },
        accountName: couriers.redxStoreId,
        warning:
          sandbox(couriers.redxSandbox) ??
          (couriers.redxWebhookToken
            ? null
            : 'No webhook token: parcel updates are not received'),
        lastActivityAt: activity.couriers.get(CourierProvider.REDX),
      },
      {
        key: 'bdcourier',
        name: 'BD Courier (fraud check)',
        category: 'COURIER',
        settingsPath: '/settings/couriers',
        required: { 'API key': couriers.bdcourierApiKey },
        accountName: null,
      },
      {
        key: 'sslcommerz',
        name: 'SSLCommerz',
        category: 'PAYMENT',
        settingsPath: '/settings/orders',
        required: {
          'store ID': orders.sslcommerzStoreId,
          'store password': orders.sslcommerzStorePassword,
        },
        accountName: orders.sslcommerzStoreId,
        warning:
          sandbox(orders.sslcommerzSandbox) ??
          (orders.sslcommerzPaymentMethodId
            ? null
            : 'No payment method: paid orders cannot be booked'),
        lastActivityAt: activity.payments.get(OrderPaymentMethod.SSLCOMMERZ),
      },
      {
        key: 'bkash',
        name: 'bKash',
        category: 'PAYMENT',
        settingsPath: '/settings/orders',
        required: {
          username: orders.bkashUsername,
          password: orders.bkashPassword,
          'app key': orders.bkashAppKey,
          'app secret': orders.bkashAppSecret,
        },
        accountName: orders.bkashUsername,
        warning:
          sandbox(orders.bkashSandbox) ??
          (orders.bkashPaymentMethodId
            ? null
            : 'No payment method: paid orders cannot be booked'),
        lastActivityAt: activity.payments.get(OrderPaymentMethod.BKASH),
      },
      {
        key: 'sms',
        name: 'SMS (REVE)',
        category: 'MESSAGING',
        settingsPath: '/settings/sms',
        required: {
          'API key': sms.reveApiKey,
          'secret key': sms.reveSecretKey,
          'sender ID': sms.reveSenderId,
        },
        accountName: sms.reveSenderId,
      },
      {
        key: 'email',
        name: 'Email (SMTP)',
        category: 'MESSAGING',
        settingsPath: '/settings/email',
        required: {
          'SMTP host': email.smtpHost,
          'from address': email.fromEmail,
        },
        accountName: hasSmtp(email) ? email.fromEmail : null,
        warning:
          email.encryption === 'none' ? 'Mail is sent unencrypted' : null,
      },
    ];
    return checks.map(toIntegration);
  }

  /** The latest traffic per channel, courier and gateway. */
  private async activity() {
    const [chat, couriers, payments] = await Promise.all([
      this.prisma.chatConversation.groupBy({
        by: ['channel'],
        _max: { lastCustomerMessageAt: true },
      }),
      this.prisma.shipment.groupBy({
        by: ['provider'],
        _max: { updatedAt: true },
      }),
      this.prisma.orderPayment.groupBy({
        by: ['gateway'],
        where: { gateway: { not: OrderPaymentMethod.COD } },
        _max: { updatedAt: true },
      }),
    ]);
    return {
      chat: new Map(chat.map((r) => [r.channel, r._max.lastCustomerMessageAt])),
      couriers: new Map(couriers.map((r) => [r.provider, r._max.updatedAt])),
      payments: new Map(payments.map((r) => [r.gateway, r._max.updatedAt])),
    };
  }
}

function toIntegration(check: Check): IntegrationDto {
  const values = Object.entries(check.required);
  const missing = values.filter(([, v]) => !v).map(([label]) => label);
  let status: IntegrationStatus;
  let problem: string | null = null;
  if (missing.length === values.length) {
    status = 'DISCONNECTED';
  } else if (missing.length > 0) {
    status = 'WARNING';
    problem = `Missing: ${missing.join(', ')}`;
  } else if (check.warning) {
    status = 'WARNING';
    problem = check.warning;
  } else {
    status = 'CONNECTED';
  }
  return {
    key: check.key,
    name: check.name,
    category: check.category,
    status,
    accountName: status === 'DISCONNECTED' ? null : check.accountName,
    lastActivityAt: check.lastActivityAt ?? null,
    problem,
    settingsPath: check.settingsPath,
  };
}
