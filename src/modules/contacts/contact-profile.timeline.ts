import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { ORIGIN_WORDS } from './contact-row.js';
import { ContactTimelineRegistry } from './contact-timeline.js';

/** Timeline source `contact`: when the contact was added, and its documents. */
@Injectable()
export class ContactProfileTimeline implements OnModuleInit {
  constructor(
    private readonly registry: ContactTimelineRegistry,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      type: 'contact',
      description: 'Added, and documents uploaded',
      events: async ({ contact, to }) => {
        const documents = await this.prisma.contactDocument.findMany({
          where: {
            contactId: contact.id,
            ...(to && { createdAt: { lte: to } }),
          },
          select: { id: true, name: true, kind: true, createdAt: true },
        });
        return [
          ...(!to || contact.createdAt <= to
            ? [
                {
                  id: contact.id,
                  at: contact.createdAt,
                  type: 'contact.created',
                  title: `Added from ${ORIGIN_WORDS[contact.origin]}`,
                },
              ]
            : []),
          ...documents.map((d) => ({
            id: d.id,
            at: d.createdAt,
            type: 'contact.document',
            title: `Document added: ${d.name}`,
          })),
        ];
      },
    });
  }
}
