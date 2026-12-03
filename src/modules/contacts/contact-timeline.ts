import { Injectable } from '@nestjs/common';
import { type Contact, Prisma } from '@prisma/client';
import { hasPermission } from '../../common/authorization/can-grant.js';
import type { Permission } from '../../common/constants/permissions.constants.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';

/** How an event changes what the contact owes. */
export type TimelineEffect = 'billed' | 'paid' | 'returned' | 'refunded';

export interface TimelineEvent {
  /** Unique within its source, e.g. the sale id. */
  id: string;
  at: Date;
  /** `<source>.<event>`: "sales.sale", "payments.received"… */
  type: string;
  title: string;
  /** The document number, e.g. "PS-000123". */
  reference?: string | null;
  branch?: { id: string; code: string; name: string } | null;
  /** The document's total. */
  amount?: Prisma.Decimal | null;
  effect?: TimelineEffect | null;
  /**
   * What it changes in the balance, from the business's side: positive
   * when the contact owes more (a sale on credit), negative when less (a
   * payment, a return; a purchase from a supplier).
   */
  dueChange?: Prisma.Decimal | null;
  /** Frontend path to open it. */
  link?: string | null;
}

/**
 * One kind of thing a contact did (sales, purchases, online orders…).
 * The owning module registers it with ContactTimelineRegistry in
 * onModuleInit. Branch-owned records stay inside the requester's scope.
 */
export interface TimelineSource {
  type: string;
  description: string;
  /** Needed to see these events, besides contacts:read. */
  permission?: Permission;
  /** Every event up to `to` (the balance needs the ones before `from`). */
  events(request: {
    contact: Contact;
    scope: BranchScope;
    to?: Date;
  }): Promise<TimelineEvent[]>;
}

@Injectable()
export class ContactTimelineRegistry {
  private readonly sources = new Map<string, TimelineSource>();

  register(source: TimelineSource): void {
    if (this.sources.has(source.type)) {
      throw new Error(`Timeline source "${source.type}" is registered twice.`);
    }
    this.sources.set(source.type, source);
  }

  all(): TimelineSource[] {
    return [...this.sources.values()];
  }
}

export interface TimelineItem extends Omit<
  TimelineEvent,
  'amount' | 'dueChange'
> {
  source: string;
  amount: string | null;
  dueChange: string | null;
  /** The balance after this event; negative is an advance. */
  dueAfter: string;
}

export interface TimelineResult {
  items: TimelineItem[];
  summary: Record<TimelineEffect | 'due', string>;
  sources: { type: string; description: string }[];
}

const ZERO = new Prisma.Decimal(0);

/**
 * Merges the sources into one timeline, newest first, with the running
 * balance after each event (the frontend's "running due").
 */
export function buildTimeline(
  bySource: { source: string; events: TimelineEvent[] }[],
  { from, limit }: { from?: Date; limit: number },
): Pick<TimelineResult, 'items' | 'summary'> {
  const all = bySource
    .flatMap(({ source, events }) => events.map((e) => ({ source, ...e })))
    .sort(
      (a, b) =>
        a.at.getTime() - b.at.getTime() ||
        `${a.source}:${a.id}`.localeCompare(`${b.source}:${b.id}`),
    );
  const totals = {
    billed: ZERO,
    paid: ZERO,
    returned: ZERO,
    refunded: ZERO,
  };
  let due = ZERO;
  const items: TimelineItem[] = [];
  for (const event of all) {
    due = due.plus(event.dueChange ?? ZERO);
    if (from && event.at < from) continue;
    if (event.effect) {
      totals[event.effect] = totals[event.effect].plus(
        (event.amount ?? event.dueChange ?? ZERO).abs(),
      );
    }
    items.push({
      ...event,
      amount: event.amount?.toFixed(4) ?? null,
      dueChange: event.dueChange?.toFixed(4) ?? null,
      dueAfter: due.toFixed(4),
    });
  }
  return {
    items: items.reverse().slice(0, limit),
    summary: {
      billed: totals.billed.toFixed(4),
      paid: totals.paid.toFixed(4),
      returned: totals.returned.toFixed(4),
      refunded: totals.refunded.toFixed(4),
      due: due.toFixed(4),
    },
  };
}

/** The sources this person may see. */
export function visibleSources(
  registry: ContactTimelineRegistry,
  user: AuthenticatedUser,
  types?: string[],
): TimelineSource[] {
  return registry
    .all()
    .filter((s) => !s.permission || hasPermission(user, s.permission))
    .filter((s) => !types?.length || types.includes(s.type));
}
