import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  AddressKind,
  AuditAction,
  type EmployeeAddress,
  type EmployeeContact,
  type EmployeePersonal,
  type Prisma,
} from '@prisma/client';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  type FileToUpload,
  MinioService,
} from '../../../infrastructure/minio/minio.service.js';
import { requirePermission } from '../../accounts/services/account-rules.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import type {
  AddressDto,
  CreateEmergencyContactDto,
  EmergencyContactDto,
  EmployeeAddressesDto,
  EmployeeDocumentDto,
  EmployeePersonalDto,
  UpdateEmergencyContactDto,
  UpdateEmployeeAddressesDto,
  UpdateEmployeePersonalDto,
} from '../dto/employee-details.dto.js';
import {
  cleanFileName,
  detectDocumentType,
  DOCUMENT_TYPES_TEXT,
  type DocumentType,
} from '../document-files.js';
import { employeeLabel, type EmployeeRow } from '../employee-row.js';
import { EmployeesService } from './employees.service.js';

/** NID and TIN changes are audited in entries only their readers see. */
const PERSONAL_SENSITIVE = {
  nidNo: 'employees:read_sensitive',
  tinNo: 'employees:read_sensitive',
} as const;

const DOCUMENT_SENSITIVE = { document: 'employee_documents:read' } as const;

/** Emergency contacts one employee may have. */
const MAX_CONTACTS = 10;

/** How long a document download link stays valid. */
const DOCUMENT_URL_TTL_SECONDS = 60 * 60;

const ADDRESS_KEYS = {
  present: AddressKind.PRESENT,
  permanent: AddressKind.PERMANENT,
} as const;

/**
 * The parts of an employee's record beyond the main profile: personal
 * details, addresses, emergency contacts and documents (Laravel
 * employees/{id}/profile, contacts, contacts/address and documents).
 * Reads need the employee to be visible (branch scope); writes need them to
 * be manageable (no escalation). Every change is in the employee's audit
 * history.
 */
@Injectable()
export class EmployeeDetailsService {
  private readonly logger = new Logger(EmployeeDetailsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly employees: EmployeesService,
    private readonly audit: AuditService,
    private readonly storage: MinioService,
  ) {}

  // -------------------------------------------------------------- personal

  async getPersonal(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<EmployeePersonalDto> {
    await this.employees.load(scope, id);
    const row = await this.prisma.employeePersonal.findUnique({
      where: { employeeId: id },
    });
    return toPersonalDto(row, canSeeSensitive(actor));
  }

  /** Changes the fields sent; null clears one. NID/TIN need read_sensitive. */
  async updatePersonal(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateEmployeePersonalDto,
  ): Promise<EmployeePersonalDto> {
    if (dto.nidNo !== undefined || dto.tinNo !== undefined) {
      requirePermission(
        actor,
        'employees:read_sensitive',
        'set NID or TIN numbers',
      );
    }
    const employee = await this.employees.loadManageable(actor, scope, id);
    const data = {
      dateOfBirth:
        dto.dateOfBirth === undefined
          ? undefined
          : dto.dateOfBirth && fromCalendarDate(dto.dateOfBirth),
      placeOfBirth: dto.placeOfBirth,
      maritalStatus: dto.maritalStatus,
      religion: dto.religion,
      bloodGroup: dto.bloodGroup,
      nidNo: dto.nidNo,
      tinNo: dto.tinNo,
      jobLevel: dto.jobLevel,
      phoneCountry: dto.phoneCountry,
    };

    const after = await this.prisma.$transaction(async (tx) => {
      const before = await tx.employeePersonal.findUnique({
        where: { employeeId: id },
      });
      const saved = await tx.employeePersonal.upsert({
        where: { employeeId: id },
        create: { employeeId: id, ...data },
        update: data,
      });
      await this.recordChange(
        employee,
        snapshotPersonal(before),
        snapshotPersonal(saved),
        tx,
        PERSONAL_SENSITIVE,
      );
      return saved;
    });
    return toPersonalDto(after, canSeeSensitive(actor));
  }

  // ------------------------------------------------------------- addresses

  async getAddresses(
    scope: BranchScope,
    id: string,
  ): Promise<EmployeeAddressesDto> {
    await this.employees.load(scope, id);
    return toAddressesDto(
      await this.prisma.employeeAddress.findMany({ where: { employeeId: id } }),
    );
  }

  /** Sets the addresses sent; null removes one, leaving one out keeps it. */
  async updateAddresses(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateEmployeeAddressesDto,
  ): Promise<EmployeeAddressesDto> {
    const employee = await this.employees.loadManageable(actor, scope, id);

    const after = await this.prisma.$transaction(async (tx) => {
      const before = await tx.employeeAddress.findMany({
        where: { employeeId: id },
      });
      for (const [key, kind] of Object.entries(ADDRESS_KEYS) as [
        keyof typeof ADDRESS_KEYS,
        AddressKind,
      ][]) {
        const value = dto[key];
        if (value === undefined) continue;
        if (value === null) {
          await tx.employeeAddress.deleteMany({
            where: { employeeId: id, kind },
          });
          continue;
        }
        const fields = addressFields(value);
        await tx.employeeAddress.upsert({
          where: { employeeId_kind: { employeeId: id, kind } },
          create: { employeeId: id, kind, ...fields },
          update: fields,
        });
      }
      const saved = await tx.employeeAddress.findMany({
        where: { employeeId: id },
      });
      await this.recordChange(
        employee,
        snapshotAddresses(before),
        snapshotAddresses(saved),
        tx,
      );
      return saved;
    });
    return toAddressesDto(after);
  }

  // ---------------------------------------------------- emergency contacts

  async listContacts(
    scope: BranchScope,
    id: string,
  ): Promise<EmergencyContactDto[]> {
    await this.employees.load(scope, id);
    return this.contactsOf(this.prisma, id);
  }

  async addContact(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: CreateEmergencyContactDto,
  ): Promise<EmergencyContactDto> {
    const employee = await this.employees.loadManageable(actor, scope, id);
    return this.prisma.$transaction(async (tx) => {
      const before = await this.contactsOf(tx, id);
      if (before.length >= MAX_CONTACTS) {
        throw new BadRequestException(
          `An employee can have at most ${MAX_CONTACTS} emergency contacts.`,
        );
      }
      const created = await tx.employeeContact.create({
        data: {
          employeeId: id,
          name: dto.name,
          relation: dto.relation ?? null,
          phone: dto.phone ?? null,
          email: dto.email ?? null,
        },
      });
      await this.recordChange(
        employee,
        snapshotContacts(before),
        snapshotContacts(await this.contactsOf(tx, id)),
        tx,
      );
      return toContactDto(created);
    });
  }

  async updateContact(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    contactId: string,
    dto: UpdateEmergencyContactDto,
  ): Promise<EmergencyContactDto> {
    const employee = await this.employees.loadManageable(actor, scope, id);
    return this.prisma.$transaction(async (tx) => {
      const before = await this.contactsOf(tx, id);
      if (!before.some((c) => c.id === contactId)) {
        throw new NotFoundException('Emergency contact not found.');
      }
      const updated = await tx.employeeContact.update({
        where: { id: contactId },
        data: dto,
      });
      await this.recordChange(
        employee,
        snapshotContacts(before),
        snapshotContacts(await this.contactsOf(tx, id)),
        tx,
      );
      return toContactDto(updated);
    });
  }

  async removeContact(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    contactId: string,
  ): Promise<void> {
    const employee = await this.employees.loadManageable(actor, scope, id);
    await this.prisma.$transaction(async (tx) => {
      const before = await this.contactsOf(tx, id);
      if (!before.some((c) => c.id === contactId)) {
        throw new NotFoundException('Emergency contact not found.');
      }
      await tx.employeeContact.delete({ where: { id: contactId } });
      await this.recordChange(
        employee,
        snapshotContacts(before),
        snapshotContacts(await this.contactsOf(tx, id)),
        tx,
      );
    });
  }

  private async contactsOf(
    db: Pick<Prisma.TransactionClient, 'employeeContact'>,
    employeeId: string,
  ): Promise<EmergencyContactDto[]> {
    const rows = await db.employeeContact.findMany({
      where: { employeeId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toContactDto);
  }

  // ------------------------------------------------------------- documents

  /** Newest first, each with a temporary download link. */
  async listDocuments(
    scope: BranchScope,
    id: string,
  ): Promise<EmployeeDocumentDto[]> {
    await this.employees.load(scope, id);
    const rows = await this.prisma.employeeDocument.findMany({
      where: { employeeId: id },
      include: { addedBy: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return Promise.all(rows.map((row) => this.toDocumentDto(row)));
  }

  /**
   * Stores every file under one document name (Laravel's upload took a name
   * and several files). Each file is checked from its bytes first; nothing
   * is saved if any is refused, and stored files are deleted again if
   * saving fails.
   */
  async uploadDocuments(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    name: string,
    files: FileToUpload[],
  ): Promise<EmployeeDocumentDto[]> {
    if (files.length === 0) {
      throw new BadRequestException('Attach at least one file as "files".');
    }
    const employee = await this.employees.loadManageable(actor, scope, id);

    const checked: {
      file: FileToUpload;
      type: DocumentType;
      fileName: string;
      key: string;
    }[] = [];
    for (const file of files) {
      const type = await detectDocumentType(file.buffer, file.originalname);
      if (!type) {
        throw new BadRequestException(
          `${cleanFileName(file.originalname, 'bin')}: only ${DOCUMENT_TYPES_TEXT} files can be uploaded.`,
        );
      }
      checked.push({
        file,
        type,
        fileName: cleanFileName(file.originalname, type.ext),
        key: `employees/${id}/documents/${randomUUID()}.${type.ext}`,
      });
    }

    const stored: string[] = [];
    try {
      for (const { file, type, key } of checked) {
        await this.storage.uploadBuffer(file.buffer, key, type.mimeType);
        stored.push(key);
      }
      const created = await this.prisma.$transaction(async (tx) => {
        const rows = [];
        for (const { file, type, fileName, key } of checked) {
          rows.push(
            await tx.employeeDocument.create({
              data: {
                employeeId: id,
                name,
                fileKey: key,
                fileName,
                mimeType: type.mimeType,
                size: file.size,
                addedById: actor.id,
              },
              include: { addedBy: { select: { id: true, name: true } } },
            }),
          );
        }
        await this.recordChange(
          employee,
          { document: null },
          { document: documentLabel(name, rows) },
          tx,
          DOCUMENT_SENSITIVE,
        );
        return rows;
      });
      return Promise.all(created.map((row) => this.toDocumentDto(row)));
    } catch (err) {
      for (const key of stored) await this.deleteStoredFile(key);
      throw err;
    }
  }

  async removeDocument(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    documentId: string,
  ): Promise<void> {
    const employee = await this.employees.loadManageable(actor, scope, id);
    const document = await this.prisma.employeeDocument.findFirst({
      where: { id: documentId, employeeId: id },
    });
    if (!document) {
      throw new NotFoundException('Document not found.');
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.employeeDocument.delete({ where: { id: documentId } });
      await this.recordChange(
        employee,
        { document: documentLabel(document.name, [document]) },
        { document: null },
        tx,
        DOCUMENT_SENSITIVE,
      );
    });
    await this.deleteStoredFile(document.fileKey);
  }

  private async toDocumentDto(
    row: Prisma.EmployeeDocumentGetPayload<{
      include: { addedBy: { select: { id: true; name: true } } };
    }>,
  ): Promise<EmployeeDocumentDto> {
    return {
      id: row.id,
      name: row.name,
      fileName: row.fileName,
      mimeType: row.mimeType,
      size: row.size,
      url: await this.storage.getPresignedUrl(
        row.fileKey,
        DOCUMENT_URL_TTL_SECONDS,
        row.fileName,
      ),
      addedBy: row.addedBy,
      createdAt: row.createdAt,
    };
  }

  /** Best effort: a leftover file is harmless, a failed request is not. */
  private async deleteStoredFile(key: string): Promise<void> {
    try {
      await this.storage.deleteFile(key);
    } catch (err) {
      this.logger.warn(
        `[EMPLOYEES] Could not delete stored file ${key}: ${(err as Error).message}`,
      );
    }
  }

  // ---------------------------------------------------------------- shared

  /** An UPDATED entry on the employee, listing the fields that changed. */
  private recordChange(
    employee: EmployeeRow,
    before: AuditSnapshot,
    after: AuditSnapshot,
    tx: Prisma.TransactionClient,
    sensitive?: Record<
      string,
      'employees:read_sensitive' | 'employee_documents:read'
    >,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.Employee,
        entityId: employee.userId,
        entityLabel: employeeLabel(employee),
        action: AuditAction.UPDATED,
        before,
        after,
        sensitive,
      },
      tx,
    );
  }
}

function canSeeSensitive(actor: AuthenticatedUser): boolean {
  return hasPermission(actor, 'employees:read_sensitive');
}

function toPersonalDto(
  row: EmployeePersonal | null,
  showSensitive: boolean,
): EmployeePersonalDto {
  return {
    dateOfBirth: row?.dateOfBirth ? toCalendarDate(row.dateOfBirth) : null,
    placeOfBirth: row?.placeOfBirth ?? null,
    maritalStatus: row?.maritalStatus ?? null,
    religion: row?.religion ?? null,
    bloodGroup: row?.bloodGroup ?? null,
    nidNo: showSensitive ? (row?.nidNo ?? null) : null,
    tinNo: showSensitive ? (row?.tinNo ?? null) : null,
    jobLevel: row?.jobLevel ?? null,
    phoneCountry: row?.phoneCountry ?? null,
    sensitiveHidden: !showSensitive,
  };
}

function snapshotPersonal(row: EmployeePersonal | null): AuditSnapshot {
  return {
    dateOfBirth: row?.dateOfBirth ? toCalendarDate(row.dateOfBirth) : null,
    placeOfBirth: row?.placeOfBirth,
    maritalStatus: row?.maritalStatus,
    religion: row?.religion,
    bloodGroup: row?.bloodGroup,
    nidNo: row?.nidNo,
    tinNo: row?.tinNo,
    jobLevel: row?.jobLevel,
    phoneCountry: row?.phoneCountry,
  };
}

function addressFields(dto: AddressDto) {
  return {
    address: dto.address,
    area: dto.area ?? null,
    district: dto.district ?? null,
    country: dto.country ?? null,
    postalCode: dto.postalCode ?? null,
  };
}

function toAddressesDto(rows: EmployeeAddress[]): EmployeeAddressesDto {
  const find = (kind: AddressKind) => {
    const row = rows.find((r) => r.kind === kind);
    return row ? addressFields(row) : null;
  };
  return {
    present: find(AddressKind.PRESENT),
    permanent: find(AddressKind.PERMANENT),
  };
}

/** "House 12, Road 5, Gulshan, Dhaka 1212, Bangladesh". */
function formatAddress(row: EmployeeAddress | undefined): string | null {
  if (!row) return null;
  const city = [row.district, row.postalCode].filter(Boolean).join(' ');
  return [row.address, row.area, city, row.country].filter(Boolean).join(', ');
}

function snapshotAddresses(rows: EmployeeAddress[]): AuditSnapshot {
  return {
    presentAddress: formatAddress(
      rows.find((r) => r.kind === AddressKind.PRESENT),
    ),
    permanentAddress: formatAddress(
      rows.find((r) => r.kind === AddressKind.PERMANENT),
    ),
  };
}

function toContactDto(row: EmployeeContact): EmergencyContactDto {
  return {
    id: row.id,
    name: row.name,
    relation: row.relation,
    phone: row.phone,
    email: row.email,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** "Karim Uddin (Brother, +8801812345678); Rina Akter (Mother)". */
function snapshotContacts(contacts: EmergencyContactDto[]): AuditSnapshot {
  const text = contacts
    .map((c) => {
      const details = [c.relation, c.phone, c.email].filter(Boolean);
      return details.length ? `${c.name} (${details.join(', ')})` : c.name;
    })
    .join('; ');
  return { emergencyContacts: text || null };
}

/** "NID copy (front.pdf, back.pdf)". */
function documentLabel(name: string, files: { fileName: string }[]): string {
  return `${name} (${files.map((f) => f.fileName).join(', ')})`;
}
