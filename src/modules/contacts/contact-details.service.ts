import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditAction,
  type ContactAddress,
  ContactDocumentKind,
} from '@prisma/client';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import type { Plain } from '../../common/types/plain.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { cleanFileName } from '../files/file-types.js';
import { fileLinkSelect } from '../files/files.service.js';
import { GeoService } from '../geo/geo.service.js';
import type {
  ContactAddressDto,
  ContactAddressInputDto,
  ContactDocumentDto,
  UpdateContactAddressDto,
} from './dto/contact-details.dto.js';
import {
  contactInclude,
  contactLabel,
  type ContactRow,
} from './contact-row.js';
import { ContactsService } from './contacts.service.js';
import {
  PartyFilesService,
  type PartyImageShape,
} from './party-files.service.js';

const documentInclude = {
  file: { select: { ...fileLinkSelect, size: true } },
  addedBy: { select: { id: true, name: true } },
} as const;

/** A contact's photo, logo, documents and saved addresses. */
@Injectable()
export class ContactDetailsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly contacts: ContactsService,
    private readonly files: PartyFilesService,
    private readonly audit: AuditService,
    private readonly geo: GeoService,
  ) {}

  // ---------------------------------------------------------------- images

  async setImage(
    actorId: string,
    id: string,
    shape: PartyImageShape,
    file: FileToUpload | undefined,
  ): Promise<ContactRow> {
    const before = await this.contacts.live(id);
    const field = shape === 'photo' ? 'photoFileId' : 'logoFileId';
    const stored = await this.files.storeImage(file, shape, actorId);
    return this.files.replace(stored, before[field], () =>
      this.saveImage(before, field, stored),
    );
  }

  async removeImage(id: string, shape: PartyImageShape): Promise<ContactRow> {
    const before = await this.contacts.live(id);
    const field = shape === 'photo' ? 'photoFileId' : 'logoFileId';
    if (!before[field]) return before;
    const row = await this.saveImage(before, field, null);
    await this.files.discard(before[field]);
    return row;
  }

  private saveImage(
    before: ContactRow,
    field: 'photoFileId' | 'logoFileId',
    fileId: string | null,
  ): Promise<ContactRow> {
    const what = field === 'photoFileId' ? 'photo' : 'logo';
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.contact.update({
        where: { id: before.id },
        data: { [field]: fileId },
        include: contactInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Contact,
          entityId: row.id,
          entityLabel: contactLabel(row),
          action: AuditAction.UPDATED,
          before: { [what]: before[field] ? 'set' : null },
          after: {
            [what]: fileId ? (before[field] ? 'replaced' : 'set') : null,
          },
        },
        tx,
      );
      return row;
    });
  }

  // ------------------------------------------------------------- documents

  async documents(id: string): Promise<ContactDocumentDto[]> {
    await this.contacts.get(id);
    const rows = await this.prisma.contactDocument.findMany({
      where: { contactId: id },
      include: documentInclude,
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rows.map((row) => this.toDocumentDto(row)));
  }

  /**
   * Stores the file (type read from its bytes, malware scan) as a document
   * of the contact (Laravel price-document, normal and chunked).
   */
  async addDocument(
    actorId: string,
    id: string,
    input: { name: string; kind?: ContactDocumentKind },
    file: FileToUpload | undefined,
  ): Promise<ContactDocumentDto> {
    const contact = await this.contacts.live(id);
    const fileId = await this.files.storeDocument(file, actorId);
    const kind = input.kind ?? ContactDocumentKind.OTHER;
    const row = await this.files.replace(fileId, null, () =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.contactDocument.create({
          data: {
            contactId: id,
            kind,
            name: input.name,
            fileId,
            addedById: actorId,
          },
          include: documentInclude,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Contact,
            entityId: id,
            entityLabel: contactLabel(contact),
            action: AuditAction.UPDATED,
            before: { document: null },
            after: { document: `${input.name} (${kind.toLowerCase()})` },
          },
          tx,
        );
        return created;
      }),
    );
    return this.toDocumentDto(row);
  }

  /**
   * Sets the price document: adds the file as a PRICE_LIST document named
   * after it, and deletes the one it replaces. Returns the contact.
   */
  async setPriceDocument(
    actorId: string,
    id: string,
    file: FileToUpload | undefined,
  ): Promise<ContactRow> {
    const before = await this.contacts.live(id);
    const name = cleanFileName(file?.originalname ?? '', 'pdf', {
      latin1: true,
    }).slice(-150);
    await this.addDocument(
      actorId,
      id,
      { name, kind: ContactDocumentKind.PRICE_LIST },
      file,
    );
    const replaced = before.documents[0];
    if (replaced) await this.removeDocument(id, replaced.id);
    return this.contacts.get(id);
  }

  /** Deletes the price document (the newest price list). Returns the contact. */
  async removePriceDocument(id: string): Promise<ContactRow> {
    const contact = await this.contacts.live(id);
    const current = contact.documents[0];
    if (current) await this.removeDocument(id, current.id);
    return this.contacts.get(id);
  }

  async removeDocument(id: string, documentId: string): Promise<void> {
    const contact = await this.contacts.live(id);
    const document = await this.prisma.contactDocument.findFirst({
      where: { id: documentId, contactId: id },
    });
    if (!document) throw new NotFoundException('Document not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.contactDocument.delete({ where: { id: documentId } });
      await this.audit.record(
        {
          entityType: AuditEntity.Contact,
          entityId: id,
          entityLabel: contactLabel(contact),
          action: AuditAction.UPDATED,
          before: { document: document.name },
          after: { document: null },
        },
        tx,
      );
    });
    await this.files.discard(document.fileId);
  }

  private async toDocumentDto(row: {
    id: string;
    kind: ContactDocumentKind;
    name: string;
    createdAt: Date;
    file: Parameters<PartyFilesService['link']>[0] & {
      originalName: string;
      mimeType: string;
      size: number;
    };
    addedBy: { id: string; name: string } | null;
  }): Promise<ContactDocumentDto> {
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      fileName: row.file.originalName,
      mimeType: row.file.mimeType,
      size: row.file.size,
      url: await this.files.link(row.file),
      addedBy: row.addedBy,
      createdAt: row.createdAt,
    };
  }

  // ------------------------------------------------------------- addresses

  async addresses(id: string): Promise<ContactAddressDto[]> {
    await this.contacts.get(id);
    const rows = await this.prisma.contactAddress.findMany({
      where: { contactId: id },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    return Promise.all(rows.map((row) => this.toAddressDto(row)));
  }

  async addAddress(
    id: string,
    dto: Plain<ContactAddressInputDto>,
  ): Promise<ContactAddressDto> {
    await this.contacts.live(id);
    const place = await this.geo.check(dto);
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.contactAddress.updateMany({
          where: { contactId: id },
          data: { isDefault: false },
        });
      }
      return tx.contactAddress.create({
        data: { ...dto, ...place, contactId: id },
      });
    });
    return this.toAddressDto(row);
  }

  async updateAddress(
    id: string,
    addressId: string,
    dto: Plain<UpdateContactAddressDto>,
  ): Promise<ContactAddressDto> {
    await this.contacts.live(id);
    const before = await this.ownAddress(id, addressId);
    const place = await this.geo.check({
      countryId: dto.countryId !== undefined ? dto.countryId : before.countryId,
      districtId:
        dto.districtId !== undefined ? dto.districtId : before.districtId,
      areaId: dto.areaId !== undefined ? dto.areaId : before.areaId,
    });
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.isDefault) {
        await tx.contactAddress.updateMany({
          where: { contactId: id, id: { not: addressId } },
          data: { isDefault: false },
        });
      }
      return tx.contactAddress.update({
        where: { id: addressId },
        data: { ...dto, ...place },
      });
    });
    return this.toAddressDto(row);
  }

  async removeAddress(id: string, addressId: string): Promise<void> {
    await this.contacts.live(id);
    await this.ownAddress(id, addressId);
    await this.prisma.contactAddress.delete({ where: { id: addressId } });
  }

  /**
   * What invoices print (Laravel Contact::invoice_address): the contact's
   * own address; else its default saved address; else the latest saved
   * one; else nothing.
   */
  async isEmailVerified(row: ContactRow): Promise<boolean | null> {
    if (!row.email) return null;
    const verified = await this.prisma.customerAccount.count({
      where: {
        contactId: row.id,
        email: row.email.toLowerCase(),
        emailVerifiedAt: { not: null },
      },
    });
    return verified > 0;
  }

  async invoiceAddress(row: ContactRow): Promise<string> {
    const own = await this.geo.addressLine({ ...row, street: row.address });
    if (own) return own;
    const saved = await this.prisma.contactAddress.findFirst({
      where: { contactId: row.id },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
    });
    return saved ? this.geo.addressLine(saved) : '';
  }

  private async ownAddress(id: string, addressId: string) {
    const row = await this.prisma.contactAddress.findFirst({
      where: { id: addressId, contactId: id },
    });
    if (!row) throw new NotFoundException('Address not found.');
    return row;
  }

  private async toAddressDto(row: ContactAddress): Promise<ContactAddressDto> {
    return {
      id: row.id,
      label: row.label,
      recipient: row.recipient,
      phone: row.phone,
      street: row.street,
      areaId: row.areaId,
      districtId: row.districtId,
      countryId: row.countryId,
      postcode: row.postcode,
      addressLine: await this.geo.addressLine(row),
      isDefault: row.isDefault,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
