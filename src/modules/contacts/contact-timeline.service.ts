import { BadRequestException, Injectable } from '@nestjs/common';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import {
  buildTimeline,
  ContactTimelineRegistry,
  type TimelineResult,
  visibleSources,
} from './contact-timeline.js';
import { ContactsService } from './contacts.service.js';
import type { ContactTimelineQueryDto } from './dto/contact-timeline.dto.js';

/**
 * A contact's history across modules (Laravel customer/supplier profile
 * tabs), newest first, with the running balance.
 */
@Injectable()
export class ContactTimelineService {
  constructor(
    private readonly contacts: ContactsService,
    private readonly registry: ContactTimelineRegistry,
  ) {}

  async timeline(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    query: ContactTimelineQueryDto,
  ): Promise<TimelineResult> {
    const contact = await this.contacts.get(id);
    const from = query.from ? new Date(query.from) : undefined;
    const to = query.to ? new Date(query.to) : undefined;
    if (from && to && from > to) {
      throw new BadRequestException('from must be before to.');
    }
    const allowed = visibleSources(this.registry, user);
    const unknown = (query.types ?? []).filter(
      (t) => !allowed.some((s) => s.type === t),
    );
    if (unknown.length > 0) {
      throw new BadRequestException(
        `Unknown timeline source: ${unknown.join(', ')}. Available: ${allowed.map((s) => s.type).join(', ')}.`,
      );
    }
    const sources = visibleSources(this.registry, user, query.types);
    const bySource = await Promise.all(
      sources.map(async (source) => ({
        source: source.type,
        events: await source.events({ contact, scope, to }),
      })),
    );
    return {
      ...buildTimeline(bySource, { from, limit: query.limit }),
      sources: allowed.map(({ type, description }) => ({ type, description })),
    };
  }
}
