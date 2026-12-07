import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  toCalendarDate,
  todayIn,
  utcOffset,
} from '../../common/time/calendar-date.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  ContactTimelineRegistry,
  type TimelineEffect,
} from '../contacts/contact-timeline.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { JournalSource, sourceLabel } from './ledger/journal-sources.js';
import { CONTACT_ACCOUNTS } from './ledger/posting-rules.js';
import { AccountingSupport } from './services/accounting-support.js';

/** What each kind of entry did to the contact's account. */
const EFFECTS: Record<string, TimelineEffect> = {
  [JournalSource.Purchase]: 'billed',
  [JournalSource.Sale]: 'billed',
  [JournalSource.Expense]: 'billed',
  [JournalSource.OtherIncome]: 'billed',
  [JournalSource.PaymentReceived]: 'paid',
  [JournalSource.PaymentSent]: 'paid',
  [JournalSource.AdvanceReceived]: 'paid',
  [JournalSource.AdvanceSent]: 'paid',
  [JournalSource.PurchaseReturn]: 'returned',
  [JournalSource.PurchaseRefund]: 'refunded',
  [JournalSource.SaleReturn]: 'returned',
  [JournalSource.SaleRefund]: 'refunded',
};

/**
 * When it happened: the moment it was recorded, or noon of its own day when
 * it was recorded on another.
 */
export function eventTime(date: Date, createdAt: Date, timeZone: string): Date {
  return todayIn(timeZone, createdAt).getTime() === date.getTime()
    ? createdAt
    : new Date(`${toCalendarDate(date)}T12:00:00${utcOffset(timeZone, date)}`);
}

/**
 * Timeline source `accounts`: every journal entry that changed what the
 * contact owes or is owed (purchases, returns, payments, due expenses).
 * Edited, deleted and voided ones are left out with their reversals.
 */
@Injectable()
export class ContactAccountsTimeline implements OnModuleInit {
  constructor(
    private readonly registry: ContactTimelineRegistry,
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly support: AccountingSupport,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      type: 'accounts',
      description: 'Purchases, returns, payments and other account entries',
      permission: 'ledgers:read',
      events: async ({ contact, scope, to }) => {
        const { timeZone } = await this.settings.get(COMPANY_SETTINGS);
        const onContact = {
          contactId: contact.id,
          account: { systemKey: { in: [...CONTACT_ACCOUNTS] } },
        };
        const entries = await this.prisma.journalEntry.findMany({
          where: {
            ...AccountingSupport.where(this.support.branches(scope)),
            reversalOfId: null,
            reversedBy: null,
            lines: { some: onContact },
          },
          select: {
            id: true,
            number: true,
            reference: true,
            date: true,
            createdAt: true,
            sourceType: true,
            branch: { select: { id: true, code: true, name: true } },
            lines: {
              where: onContact,
              select: { debit: true, credit: true },
            },
          },
        });
        return entries
          .map((entry) => {
            const net = entry.lines.reduce(
              (total, line) => total.plus(line.debit).minus(line.credit),
              new Prisma.Decimal(0),
            );
            return {
              id: entry.id,
              at: eventTime(entry.date, entry.createdAt, timeZone),
              type: `accounts.${entry.sourceType.toLowerCase()}`,
              title: sourceLabel(entry.sourceType),
              reference: entry.reference ?? entry.number,
              branch: entry.branch,
              amount: net.abs(),
              effect: EFFECTS[entry.sourceType] ?? null,
              dueChange: net,
            };
          })
          .filter((event) => !event.amount.isZero() && (!to || event.at <= to));
      },
    });
  }
}
