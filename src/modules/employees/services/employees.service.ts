import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { hash } from '@node-rs/bcrypt';
import {
  AuditAction,
  FilePurpose,
  JobHistoryType,
  Prisma,
  SessionEndReason,
} from '@prisma/client';
import {
  assertCanGrant,
  hasPermission,
} from '../../../common/authorization/can-grant.js';
import { toOrderBy } from '../../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { fromCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { FilesService } from '../../files/files.service.js';
import { SessionService } from '../../auth/services/session.service.js';
import {
  AccountRulesService,
  rolePermissionNames,
  requirePermission,
  userAccessScope,
} from '../../accounts/services/account-rules.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import type { AuditLogDto } from '../../audit/dto/audit-log.dto.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { UsersService } from '../../users/users.service.js';
import {
  EMPLOYEE_SORT_FIELDS,
  type CreateEmployeeDto,
  type EmployeeDto,
  type EmployeeListQueryDto,
  type MakeEmployeeDto,
  type UpdateEmployeeDto,
} from '../dto/employee.dto.js';
import type { AddJobChangeDto } from '../dto/employee-details.dto.js';
import { jobChangeDateError } from '../job-history-rules.js';
import { DaysOffService } from './days-off.service.js';
import {
  JOB_TYPE_NAMES,
  JobHistoryService,
  sameValue,
  type JobValue,
} from './job-history.service.js';
import {
  employeeInclude,
  employeeLabel,
  parseEmployeeCode,
  snapshotEmployee,
  toEmployeeDto,
  type EmployeeRow,
} from '../employee-row.js';
import {
  InvalidImageError,
  squareWebp,
} from '../../../infrastructure/images/image-processor.js';
import {
  PHOTO_FORMATS,
  PHOTO_SIZE,
  PHOTO_THUMB_SIZE,
} from '../photo.constants.js';

/** The lookups an employee refers to; undefined means "not being set". */
export interface EmployeeReferences {
  departmentId?: string;
  designationId?: string;
  statusId?: string;
  workShiftId?: string | null;
}

/** On their own record, people may change only their contact details. */
const SELF_EDITABLE_FIELDS = new Set([
  'name',
  'email',
  'phone',
  'gender',
  'removePhoto',
]);

export type AccountState = 'active' | 'deleted' | 'any';

/** Salary changes are audited in entries only salary readers see. */
export const EMPLOYEE_SENSITIVE = { salary: 'salaries:read' } as const;
const SENSITIVE = EMPLOYEE_SENSITIVE;

/**
 * Employees are accounts with an HR profile: a user (sign-in, role,
 * branches) plus department, designation, status and salary. This service
 * creates, edits, deletes and restores them, keeps their dated job history
 * in step, and records every change in the audit log; UsersService keeps
 * serving lookups and the auth cache.
 *
 * Rules, on top of the route permissions:
 * - Branch scope: you see and manage only employees in your branches, and
 *   assign only branches you have access to (super admin and
 *   branches:access_all: every branch).
 * - No escalation: you can only manage employees whose permissions you hold,
 *   and only give roles whose permissions you hold.
 * - Salary: shown only with salaries:read, set only with salaries:write.
 * - Your own record: only name, email, phone and gender; never delete or
 *   deactivate yourself.
 */
@Injectable()
export class EmployeesService {
  private readonly logger = new Logger(EmployeesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly accounts: AccountRulesService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly jobHistory: JobHistoryService,
    private readonly daysOff: DaysOffService,
  ) {}

  async list(
    actor: AuthenticatedUser,
    scope: BranchScope,
    query: EmployeeListQueryDto,
  ): Promise<PaginatedResult<EmployeeDto>> {
    const where = employeeListWhere(scope, query);

    const [rows, total] = await Promise.all([
      this.prisma.employee.findMany({
        where,
        include: employeeInclude,
        orderBy: employeeOrderBy(query),
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.employee.count({ where }),
    ]);
    const showSalary = hasPermission(actor, 'salaries:read');
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row, showSalary))),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<EmployeeDto> {
    return this.toDto(
      await this.load(scope, id),
      hasPermission(actor, 'salaries:read'),
    );
  }

  /** The signed-in person's own record, salary included. */
  async findOwn(actor: AuthenticatedUser): Promise<EmployeeDto> {
    return this.toDto(await this.loadOwn(actor), true);
  }

  /** Your own photo: needs no permission. */
  async setOwnPhoto(
    actor: AuthenticatedUser,
    file: FileToUpload | null,
  ): Promise<EmployeeDto> {
    return this.replacePhoto(actor, await this.loadOwn(actor), file);
  }

  /**
   * Creates the account and profile, with an optional photo, then (if the
   * account is active) emails a link to set the password. Nobody can sign in
   * to it until then.
   */
  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateEmployeeDto,
    photo?: FileToUpload,
  ): Promise<EmployeeDto> {
    assertDaysOffSent(dto);
    const branchIds = dto.branchIds ?? [];
    const isActive = dto.isActive ?? true;
    if (dto.salary !== undefined) {
      requirePermission(actor, 'salaries:write', 'set a salary');
    }
    await this.accounts.assertCanGiveRole(actor, dto.roleId);
    await this.accounts.assertBranchesAssignable(scope, branchIds);
    await this.assertReferences(dto);
    await this.accounts.assertEmailFree(dto.email);
    // Unknown to anyone: the employee sets a real one from the email link.
    const password = await hash(randomBytes(32).toString('base64url'));
    const userId = randomUUID();
    const stored = photo ? await this.uploadPhoto(actor.id, photo) : null;

    const { user, label } = await this.withUploadedPhoto(stored, () =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            id: userId,
            email: dto.email,
            name: dto.name,
            phone: dto.phone,
            password,
            roleId: dto.roleId,
            isActive,
            branches: {
              create: branchIds.map((branchId) => ({ branchId })),
            },
            employee: {
              create: {
                gender: dto.gender,
                statusId: dto.statusId,
                workShiftId: dto.workShiftId ?? null,
                joiningDate: fromCalendarDate(dto.joiningDate),
                salary: dto.salary ?? null,
                photoFileId: stored,
                departmentId: dto.departmentId,
                designationId: dto.designationId,
              },
            },
          },
          select: { id: true, email: true, name: true },
        });
        await this.startDaysOff(tx, created.id, dto, actor.id);
        const row = await tx.employee.findUniqueOrThrow({
          where: { userId: created.id },
          include: employeeInclude,
        });
        await this.jobHistory.start(tx, created.id, row, actor.id);
        await this.audit.record(
          {
            entityType: AuditEntity.Employee,
            entityId: created.id,
            entityLabel: employeeLabel(row),
            action: AuditAction.CREATED,
            after: snapshotEmployee(row),
            sensitive: SENSITIVE,
          },
          tx,
        );
        return { user: created, label: employeeLabel(row) };
      }),
    );

    // An inactive account cannot set a password; send the link on activation
    // with POST /employees/:id/invite.
    if (isActive) {
      await this.accounts.sendInvite(user, {
        entityType: AuditEntity.Employee,
        label,
      });
    }
    return this.findById(actor, scope, user.id);
  }

  /**
   * Updates the fields sent. A new `photo` file replaces the photo and
   * `removePhoto` removes it; the old file is deleted afterwards.
   */
  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateEmployeeDto,
    photo?: FileToUpload,
  ): Promise<EmployeeDto> {
    const current = await this.loadManageable(actor, scope, id);
    if (id === actor.id) {
      assertSelfEditable(dto);
    }
    assertDaysOffSent(dto);
    if (photo && dto.removePhoto) {
      throw new BadRequestException(
        'Send either a new photo or removePhoto, not both.',
      );
    }
    if (dto.salary !== undefined) {
      requirePermission(actor, 'salaries:write', 'change a salary');
    }
    const deactivating = dto.isActive === false && current.user.isActive;

    if (dto.roleId && dto.roleId !== current.user.role?.id) {
      await this.accounts.assertCanGiveRole(actor, dto.roleId);
    }
    let branchIds: string[] | undefined;
    if (dto.branchIds) {
      await this.accounts.assertBranchesAssignable(scope, dto.branchIds);
      branchIds = await this.accounts.mergeOutOfScopeBranches(
        scope,
        id,
        dto.branchIds,
      );
    }
    await this.assertReferences(dto);
    if (dto.email && dto.email !== current.user.email) {
      await this.accounts.assertEmailFree(dto.email);
    }
    const joiningDate = dto.joiningDate
      ? fromCalendarDate(dto.joiningDate)
      : undefined;
    const joiningDateMoves =
      joiningDate !== undefined &&
      joiningDate.getTime() !== current.joiningDate.getTime();
    const photoChanges = Boolean(photo) || dto.removePhoto === true;
    const stored = photo ? await this.uploadPhoto(actor.id, photo) : null;

    await this.withUploadedPhoto(stored, () =>
      this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id },
          data: {
            name: dto.name,
            email: dto.email,
            phone: dto.phone,
            roleId: dto.roleId,
            isActive: dto.isActive,
            // Deactivation revokes every token at once.
            ...(deactivating && { tokenVersion: { increment: 1 } }),
          },
        });
        await tx.employee.update({
          where: { userId: id },
          data: {
            gender: dto.gender,
            statusId: dto.statusId,
            workShiftId: dto.workShiftId,
            joiningDate,
            salary: dto.salary,
            departmentId: dto.departmentId,
            designationId: dto.designationId,
            ...(photoChanges && {
              photoFileId: stored,
            }),
          },
        });
        if (branchIds) {
          await this.accounts.replaceBranches(tx, id, branchIds);
        }

        // The update above holds the employee row until the end.
        if (joiningDateMoves) {
          await this.daysOff.moveJoiningDate(
            tx,
            id,
            current.joiningDate,
            joiningDate,
          );
        }
        if (dto.weekendDays !== undefined) {
          await this.daysOff.set(
            tx,
            { userId: id, joiningDate: joiningDate ?? current.joiningDate },
            dto.weekendDays,
            dto.weekendDaysFrom,
            actor.id,
          );
        }
        const after = await tx.employee.findUniqueOrThrow({
          where: { userId: id },
          include: employeeInclude,
        });
        if (joiningDateMoves) {
          await this.jobHistory.moveJoiningDate(tx, id, after.joiningDate);
        }
        // Department, designation, status or salary changes start today.
        await this.jobHistory.sync(tx, id, after, actor.id);
        await this.audit.record(
          {
            entityType: AuditEntity.Employee,
            entityId: id,
            entityLabel: employeeLabel(after),
            action: AuditAction.UPDATED,
            before: snapshotEmployee(current),
            after: snapshotEmployee(after),
            sensitive: SENSITIVE,
          },
          tx,
        );
      }),
    );

    if (photoChanges) {
      await this.deleteStoredPhoto(current.photoFileId);
    }
    if (deactivating) {
      await this.sessions.revokeAll(id, SessionEndReason.ACCOUNT_DEACTIVATED);
    }
    // Role, branches, status, name and email are all in the cached profile.
    await this.users.invalidateAuthCache(id);
    return this.findById(actor, scope, id);
  }

  /**
   * Emails a new set-password link, e.g. after the first one expired or the
   * account was activated. Earlier links stay valid until they expire.
   */
  async resendInvite(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const employee = await this.loadManageable(actor, scope, id);
    if (!employee.user.isActive) {
      throw new BadRequestException(
        'The account is inactive. Activate it first.',
      );
    }
    await this.accounts.sendInvite(employee.user, {
      entityType: AuditEntity.Employee,
      label: employeeLabel(employee),
    });
  }

  /**
   * Deletes the employee: the account is deactivated and signed out
   * everywhere at once, and stops appearing in lists. The records stay, so
   * their past work (sales, stock moves) keeps pointing at them, and the
   * employee can be restored.
   */
  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    if (id === actor.id) {
      throw new BadRequestException('You cannot delete yourself.');
    }
    const employee = await this.loadManageable(actor, scope, id);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          isActive: false,
          tokenVersion: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Employee,
          entityId: id,
          entityLabel: employeeLabel(employee),
          action: AuditAction.DELETED,
        },
        tx,
      );
    });
    await this.sessions.revokeAll(id, SessionEndReason.ACCOUNT_DELETED);
    await this.users.invalidateAuthCache(id);
  }

  /**
   * Brings a deleted employee back with an active account. Their password is
   * unchanged; send a new link if they need one.
   */
  async restore(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<EmployeeDto> {
    const employee = await this.loadManageable(actor, scope, id, 'deleted');

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { deletedAt: null, isActive: true },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Employee,
          entityId: id,
          entityLabel: employeeLabel(employee),
          action: AuditAction.RESTORED,
        },
        tx,
      );
    });
    await this.users.invalidateAuthCache(id);
    return this.findById(actor, scope, id);
  }

  /**
   * The employee's entries in the audit log, newest first. Salary changes
   * are left out for anyone without salaries:read.
   */
  async history(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    page: number,
    limit: number,
  ): Promise<PaginatedResult<AuditLogDto>> {
    await this.load(scope, id, 'any');
    return this.audit.list(
      actor,
      { entityType: AuditEntity.Employee, entityId: id },
      page,
      limit,
    );
  }

  /**
   * Gives an existing account (a director, or an account invited without a
   * profile) an employee profile, with its job history from the joining
   * date.
   */
  async makeEmployee(
    actor: AuthenticatedUser,
    scope: BranchScope,
    userId: string,
    dto: MakeEmployeeDto,
  ): Promise<EmployeeDto> {
    if (userId === actor.id) {
      throw new ForbiddenException(
        'You cannot make yourself an employee. Ask another administrator.',
      );
    }
    assertDaysOffSent(dto);
    if (dto.salary !== undefined && dto.salary !== null) {
      requirePermission(actor, 'salaries:write', 'set a salary');
    }
    const account = await this.prisma.user.findFirst({
      where: {
        AND: [
          { id: userId, deletedAt: null, isSuperAdmin: null },
          userAccessScope(scope),
        ],
      },
      select: {
        role: {
          select: {
            permissions: { select: { permission: { select: { name: true } } } },
          },
        },
        employee: { select: { userId: true } },
      },
    });
    if (!account) {
      throw new NotFoundException('Account not found.');
    }
    if (account.employee) {
      throw new ConflictException('This account is already an employee.');
    }
    assertCanGrant(actor, rolePermissionNames(account.role));
    await this.assertReferences(dto);

    await this.prisma.$transaction(async (tx) => {
      await tx.employee.create({
        data: {
          userId,
          gender: dto.gender,
          statusId: dto.statusId,
          workShiftId: dto.workShiftId ?? null,
          joiningDate: fromCalendarDate(dto.joiningDate),
          salary: dto.salary ?? null,
          departmentId: dto.departmentId,
          designationId: dto.designationId,
        },
      });
      await this.startDaysOff(tx, userId, dto, actor.id);
      const row = await tx.employee.findUniqueOrThrow({
        where: { userId },
        include: employeeInclude,
      });
      await this.jobHistory.start(tx, userId, row, actor.id);
      await this.audit.record(
        {
          entityType: AuditEntity.Employee,
          entityId: userId,
          entityLabel: employeeLabel(row),
          action: AuditAction.CREATED,
          after: snapshotEmployee(row),
          sensitive: SENSITIVE,
        },
        tx,
      );
    });
    return this.findById(actor, scope, userId);
  }

  /** Days off of a new employee count from the joining date on. */
  private async startDaysOff(
    tx: Prisma.TransactionClient,
    userId: string,
    dto: Pick<
      CreateEmployeeDto,
      'joiningDate' | 'weekendDays' | 'weekendDaysFrom'
    >,
    actorId: string,
  ): Promise<void> {
    if (!dto.weekendDays) return;
    await this.daysOff.set(
      tx,
      { userId, joiningDate: fromCalendarDate(dto.joiningDate) },
      dto.weekendDays,
      dto.weekendDaysFrom ?? dto.joiningDate,
      actorId,
    );
  }

  /** Your own job history, salary included. */
  async ownJobHistory(actor: AuthenticatedUser) {
    const own = await this.loadOwn(actor);
    return this.jobHistory.list(own.userId, true);
  }

  /** The employee's dated job history; salaries need salaries:read. */
  async jobHistoryOf(actor: AuthenticatedUser, scope: BranchScope, id: string) {
    const employee = await this.load(scope, id, 'any');
    return this.jobHistory.list(
      employee.userId,
      this.canSeeSalary(actor, employee),
    );
  }

  /**
   * Records a change of department, designation, status or salary from a
   * date (default today), and makes it the current value. The change may be
   * back-dated, down to the start of the current value; on that very day it
   * corrects the current value instead.
   */
  async changeJob(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: AddJobChangeDto,
  ) {
    if (id === actor.id) {
      throw new ForbiddenException(
        'You cannot change your own job history. Ask another administrator.',
      );
    }
    const isSalary = dto.type === JobHistoryType.SALARY;
    if (isSalary) {
      requirePermission(actor, 'salaries:write', 'change a salary');
    }
    const current = await this.loadManageable(actor, scope, id);
    const what = JOB_TYPE_NAMES[dto.type];

    let value: JobValue;
    let fields: Prisma.EmployeeUncheckedUpdateInput;
    if (isSalary) {
      value = {
        refId: null,
        label: null,
        amount: new Prisma.Decimal(dto.amount!),
      };
      fields = { salary: dto.amount };
    } else {
      const ref = await this.findReference(
        dto.type as Exclude<JobHistoryType, 'SALARY'>,
        dto.refId!,
      );
      value = { refId: ref.id, label: ref.name, amount: null };
      fields =
        dto.type === JobHistoryType.DEPARTMENT
          ? { departmentId: ref.id }
          : dto.type === JobHistoryType.DESIGNATION
            ? { designationId: ref.id }
            : { statusId: ref.id };
    }
    const today = this.jobHistory.today();
    const startDate = dto.startDate ? fromCalendarDate(dto.startDate) : today;

    await this.prisma.$transaction(async (tx) => {
      // Also locks the employee row until the history is written.
      const after = await tx.employee.update({
        where: { userId: id },
        data: fields,
        include: employeeInclude,
      });
      const open = await this.jobHistory.currentRow(tx, id, dto.type);
      if (open && sameValue(open, value)) {
        throw new BadRequestException(
          `The ${what} is already ${value.label ?? value.amount?.toFixed(2)}.`,
        );
      }
      const error = jobChangeDateError({
        startDate,
        today,
        joiningDate: current.joiningDate,
        currentStart: open?.startDate ?? null,
        what,
      });
      if (error) {
        throw new BadRequestException(error);
      }
      await this.jobHistory.change(
        tx,
        id,
        dto.type,
        value,
        startDate,
        actor.id,
        dto.remarks ?? null,
      );
      await this.audit.record(
        {
          entityType: AuditEntity.Employee,
          entityId: id,
          entityLabel: employeeLabel(after),
          action: AuditAction.UPDATED,
          before: snapshotEmployee(current),
          after: snapshotEmployee(after),
          sensitive: SENSITIVE,
        },
        tx,
      );
    });
    return this.jobHistory.list(id, hasPermission(actor, 'salaries:read'));
  }

  /** A department, designation or status by id, with its name; 400 if none. */
  private async findReference(
    type: Exclude<JobHistoryType, 'SALARY'>,
    id: string,
  ): Promise<{ id: string; name: string }> {
    const found =
      type === JobHistoryType.DEPARTMENT
        ? await this.prisma.department.findUnique({
            where: { id },
            select: { id: true, name: true },
          })
        : type === JobHistoryType.DESIGNATION
          ? await this.prisma.designation.findUnique({
              where: { id },
              select: { id: true, name: true },
            })
          : await this.prisma.employeeStatus
              .findUnique({ where: { id }, select: { id: true, label: true } })
              .then((s) => s && { id: s.id, name: s.label });
    if (!found) {
      const name = JOB_TYPE_NAMES[type];
      throw new BadRequestException(
        `${name[0].toUpperCase()}${name.slice(1)} not found.`,
      );
    }
    return found;
  }

  /** Your own employee record; 404 if you have none (the super admin). */
  async loadOwn(actor: AuthenticatedUser): Promise<EmployeeRow> {
    const row = await this.prisma.employee.findFirst({
      where: { userId: actor.id, user: { deletedAt: null } },
      include: employeeInclude,
    });
    if (!row) {
      throw new NotFoundException('You do not have an employee profile.');
    }
    return row;
  }

  /**
   * Uploads the new photo, points the employee at it and audits the change
   * in one transaction, then deletes the old file. If saving fails, the
   * uploaded file is removed again.
   */
  private async replacePhoto(
    actor: AuthenticatedUser,
    employee: EmployeeRow,
    file: FileToUpload | null,
  ): Promise<EmployeeDto> {
    if (!file && !employee.photoFileId) {
      return this.toDto(employee, this.canSeeSalary(actor, employee));
    }
    const stored = file ? await this.uploadPhoto(actor.id, file) : null;

    const updated = await this.withUploadedPhoto(stored, () =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.employee.update({
          where: { userId: employee.userId },
          data: {
            photoFileId: stored,
          },
          include: employeeInclude,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.Employee,
            entityId: employee.userId,
            entityLabel: employeeLabel(row),
            action: AuditAction.UPDATED,
            before: snapshotEmployee(employee),
            after: snapshotEmployee(row),
            sensitive: SENSITIVE,
          },
          tx,
        );
        return row;
      }),
    );

    await this.deleteStoredPhoto(employee.photoFileId);
    return this.toDto(updated, this.canSeeSalary(actor, employee));
  }

  /**
   * Turns the upload into a 512px photo with a 128px copy (square WebP,
   * upright, without metadata such as GPS location) and stores it as a new
   * private file; returns its id. Anything that is not a usable JPEG, PNG
   * or WebP is refused.
   */
  private async uploadPhoto(
    uploadedById: string,
    file: FileToUpload,
  ): Promise<string> {
    let photo: Awaited<ReturnType<typeof squareWebp>>[number];
    let thumb: Buffer;
    try {
      [photo, { buffer: thumb }] = await squareWebp(
        file.buffer,
        [PHOTO_SIZE, PHOTO_THUMB_SIZE],
        { formats: PHOTO_FORMATS },
      );
    } catch (err) {
      if (err instanceof InvalidImageError) {
        throw new BadRequestException(`Photo: ${err.message}`);
      }
      throw err;
    }
    const stored = await this.files.storeImage({
      purpose: FilePurpose.EMPLOYEE_PHOTO,
      buffer: photo.buffer,
      width: photo.width,
      height: photo.height,
      variants: { [PHOTO_THUMB_SIZE]: thumb },
      originalName: 'photo.webp',
      uploadedById,
    });
    return stored.id;
  }

  /** Runs the save; if it fails, the just-stored photo is deleted again. */
  private async withUploadedPhoto<T>(
    stored: string | null,
    save: () => Promise<T>,
  ): Promise<T> {
    try {
      return await save();
    } catch (err) {
      await this.deleteStoredPhoto(stored);
      throw err;
    }
  }

  /**
   * Deletes a photo file (the previous one, after a replace or removal).
   * Best effort: a leftover file is harmless (the nightly cleanup takes
   * it), a failed request is not.
   */
  private async deleteStoredPhoto(fileId: string | null): Promise<void> {
    if (!fileId) return;
    try {
      await this.files.remove([fileId]);
    } catch (err) {
      this.logger.warn(
        `[EMPLOYEES] Could not delete photo ${fileId}: ${(err as Error).message}`,
      );
    }
  }

  private canSeeSalary(actor: AuthenticatedUser, employee: EmployeeRow) {
    return (
      employee.userId === actor.id || hasPermission(actor, 'salaries:read')
    );
  }

  private async toDto(
    row: EmployeeRow,
    showSalary: boolean,
  ): Promise<EmployeeDto> {
    const [photoUrl, photoThumbUrl] = row.photo
      ? await Promise.all([
          this.files.url(row.photo),
          this.files.url(row.photo, { width: PHOTO_THUMB_SIZE }),
        ])
      : [null, null];
    return toEmployeeDto(row, {
      showSalary,
      photoUrl,
      photoThumbUrl,
    });
  }

  /** Loads an employee the request can see; 404 otherwise. */
  async load(
    scope: BranchScope,
    id: string,
    state: AccountState = 'active',
  ): Promise<EmployeeRow> {
    const employee = await this.prisma.employee.findFirst({
      where: { AND: [{ userId: id }, accountState(state), accessScope(scope)] },
      include: employeeInclude,
    });
    if (!employee) {
      throw new NotFoundException('Employee not found.');
    }
    return employee;
  }

  /** Like `load`, and the actor must hold every permission the employee has. */
  async loadManageable(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    state: AccountState = 'active',
  ): Promise<EmployeeRow> {
    const employee = await this.load(scope, id, state);
    assertCanGrant(actor, rolePermissionNames(employee.user.role));
    return employee;
  }

  private async assertReferences(refs: EmployeeReferences): Promise<void> {
    const checks: [string | null | undefined, () => Promise<number>, string][] =
      [
        [
          refs.departmentId,
          () =>
            this.prisma.department.count({ where: { id: refs.departmentId } }),
          'Department not found.',
        ],
        [
          refs.designationId,
          () =>
            this.prisma.designation.count({
              where: { id: refs.designationId },
            }),
          'Designation not found.',
        ],
        [
          refs.statusId,
          () =>
            this.prisma.employeeStatus.count({ where: { id: refs.statusId } }),
          'Employee status not found.',
        ],
        [
          refs.workShiftId,
          () =>
            this.prisma.workShift.count({
              where: { id: refs.workShiftId ?? undefined },
            }),
          'Work shift not found.',
        ],
      ];
    for (const [id, count, message] of checks) {
      if (id && !(await count())) {
        throw new BadRequestException(message);
      }
    }
  }
}

function assertDaysOffSent(
  dto: Pick<UpdateEmployeeDto, 'weekendDays' | 'weekendDaysFrom'>,
): void {
  if (dto.weekendDaysFrom && dto.weekendDays === undefined) {
    throw new BadRequestException('weekendDaysFrom: send weekendDays with it.');
  }
}

/** Throws if the update touches anything but your own contact details. */
function assertSelfEditable(dto: UpdateEmployeeDto): void {
  const blocked = Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field)
    .filter((field) => !SELF_EDITABLE_FIELDS.has(field));
  if (blocked.length > 0) {
    throw new ForbiddenException(
      `You cannot change your own ${blocked.join(', ')}. Ask another administrator.`,
    );
  }
}

/** The employees list's filters (shared with the employees export). */
export type EmployeeListFilters = Pick<
  EmployeeListQueryDto,
  | 'search'
  | 'departmentId'
  | 'designationId'
  | 'roleId'
  | 'statusId'
  | 'workShiftId'
  | 'isActive'
  | 'gender'
  | 'deleted'
>;

export function employeeListWhere(
  scope: BranchScope,
  query: EmployeeListFilters,
): Prisma.EmployeeWhereInput {
  return {
    AND: [
      accountState(query.deleted ? 'deleted' : 'active'),
      listScope(scope),
      searchFilter(query.search),
      query.roleId ? { user: { roleId: query.roleId } } : {},
      query.isActive !== undefined
        ? { user: { isActive: query.isActive } }
        : {},
    ],
    departmentId: query.departmentId,
    designationId: query.designationId,
    statusId: query.statusId,
    workShiftId: query.workShiftId,
    gender: query.gender,
  };
}

function accountState(state: AccountState): Prisma.EmployeeWhereInput {
  if (state === 'any') return {};
  return {
    user: { deletedAt: state === 'deleted' ? { not: null } : null },
  };
}

/** Employees in branches the user may access (all for all-access users). */
export function accessScope(scope: BranchScope): Prisma.EmployeeWhereInput {
  return scope.hasAllAccess ? {} : { user: userAccessScope(scope) };
}

/**
 * Records of an employee: your own, and with `canRead` those of everyone in
 * reach. Full access is no filter at all: Prisma drops an empty filter from
 * an OR, so `OR: [own, { employee: {} }]` would find your own ones only.
 */
export function ownOrAccessible(
  actorId: string,
  scope: BranchScope,
  canRead: boolean,
): {
  OR?: ({ employeeId: string } | { employee: Prisma.EmployeeWhereInput })[];
} {
  if (!canRead) return { OR: [{ employeeId: actorId }] };
  if (scope.hasAllAccess) return {};
  return { OR: [{ employeeId: actorId }, { employee: accessScope(scope) }] };
}

/** Lists narrow to the selected branch (X-Branch-Id) when there is one. */
export function listScope(scope: BranchScope): Prisma.EmployeeWhereInput {
  if (scope.branchId) {
    return { user: { branches: { some: { branchId: scope.branchId } } } };
  }
  return accessScope(scope);
}

/** Matches name, email, phone, or the employee code (EMP-0042, 42). */
export function searchFilter(raw?: string): Prisma.EmployeeWhereInput {
  const search = raw?.trim();
  if (!search) return {};
  const employeeNo = parseEmployeeCode(search);
  return {
    OR: [
      { user: { name: { contains: search, mode: 'insensitive' } } },
      { user: { email: { contains: search, mode: 'insensitive' } } },
      { user: { phone: { contains: search } } },
      ...(employeeNo !== null ? [{ employeeNo }] : []),
    ],
  };
}

function employeeOrderBy(
  query: EmployeeListQueryDto,
): Prisma.EmployeeOrderByWithRelationInput {
  if (!query.sortBy) return { user: { name: 'asc' } };
  const order = toOrderBy(query, EMPLOYEE_SORT_FIELDS, 'name');
  return 'name' in order ? { user: { name: order.name } } : order;
}
