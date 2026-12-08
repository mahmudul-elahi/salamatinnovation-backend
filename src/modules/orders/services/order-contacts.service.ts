import { Injectable } from '@nestjs/common';
import { AuditAction, ContactOrigin } from '@prisma/client';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import { contactLabel } from '../../contacts/contact-row.js';
import { ORIGIN_START } from '../../contacts/contact-types.js';

/** The contact behind a storefront customer: one per phone number. */
@Injectable()
export class OrderContacts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Finds (restoring a deleted one) or adds the contact. Its name and other
   * details stay: the phone number is not confirmed.
   */
  async forPhone(person: {
    phone: string;
    name: string;
    email: string | null;
  }): Promise<string> {
    const found = await this.existing(person.phone);
    if (found) return found;
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Emails are unique among contacts that are not deleted.
        const taken =
          person.email &&
          (await tx.contact.findFirst({
            where: { email: person.email, deletedAt: null },
            select: { id: true },
          }));
        const row = await tx.contact.create({
          data: {
            phone: person.phone,
            name: person.name,
            email: taken ? null : person.email,
            origin: ContactOrigin.STOREFRONT,
            ...ORIGIN_START.STOREFRONT,
          },
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Contact,
            entityId: row.id,
            entityLabel: contactLabel(row),
            action: AuditAction.CREATED,
            after: { name: row.name, phone: row.phone, origin: row.origin },
          },
          tx,
        );
        return row.id;
      });
    } catch (err) {
      // Someone added the phone number at the same moment.
      const other = isUniqueViolation(err)
        ? await this.existing(person.phone)
        : null;
      if (other) return other;
      throw err;
    }
  }

  private async existing(phone: string): Promise<string | null> {
    const row = await this.prisma.contact.findUnique({ where: { phone } });
    if (!row) return null;
    if (row.isCustomer && row.isOnline && !row.deletedAt) return row.id;
    await this.prisma.$transaction(async (tx) => {
      await tx.contact.update({
        where: { id: row.id },
        data: { isCustomer: true, isOnline: true, deletedAt: null },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Contact,
          entityId: row.id,
          entityLabel: contactLabel(row),
          action: row.deletedAt ? AuditAction.RESTORED : AuditAction.UPDATED,
          before: { isCustomer: row.isCustomer, isOnline: row.isOnline },
          after: { isCustomer: true, isOnline: true },
        },
        tx,
      );
    });
    return row.id;
  }
}
