import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hash } from '@node-rs/bcrypt';
import { AuditAction, type Prisma, SessionEndReason } from '@prisma/client';
import {
  assertCanGrant,
  hasPermission,
} from '../../../common/authorization/can-grant.js';
import { toOrderBy } from '../../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Env } from '../../../config/env.schema.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { MailService } from '../../../infrastructure/mail/mail.service.js';
import {
  type FileToUpload,
  MinioService,
} from '../../../infrastructure/minio/minio.service.js';
import { PASSWORD_SETUP_TOKEN_TTL_MS } from '../../auth/auth.constants.js';
import { PasswordService } from '../../auth/services/password.service.js';
import { SessionService } from '../../auth/services/session.service.js';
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
  type UpdateEmployeeDto,
} from '../dto/employee.dto.js';
import {
  employeeInclude,
  employeeLabel,
  parseEmployeeCode,
  snapshotEmployee,
  toEmployeeDto,
  type EmployeeRow,
} from '../employee-row.js';
import { renderEmployeeInvite } from '../mail/employee-invite.mail.js';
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
interface EmployeeReferences {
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

type AccountState = 'active' | 'deleted' | 'any';

/** The stored files of one photo upload. */
interface StoredPhoto {
  photoKey: string;
  photoThumbKey: string;
}

/** How long a photo link in a response stays valid. */
const PHOTO_URL_TTL_SECONDS = 60 * 60;

/** Salary changes are audited in entries only salary readers see. */
const SENSITIVE = { salary: 'salaries:read' } as const;

/**
 * Employees are the staff accounts: a user (sign-in, role, branches) plus an
 * HR profile. This service creates, edits, deletes and restores them, and
 * records every change in the employee's history; UsersService keeps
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
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    private readonly storage: MinioService,
    config: ConfigService<Env, true>,
  ) {
    this.appUrl = config.get('APP_URL', { infer: true }).replace(/\/+$/, '');
  }

  async list(
    actor: AuthenticatedUser,
    scope: BranchScope,
    query: EmployeeListQueryDto,
  ): Promise<PaginatedResult<EmployeeDto>> {
    const where: Prisma.EmployeeWhereInput = {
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
    const branchIds = dto.branchIds ?? [];
    const isActive = dto.isActive ?? true;
    if (dto.salary !== undefined) {
      requirePermission(actor, 'salaries:write', 'set a salary');
    }
    assertCanGrant(actor, await this.rolePermissions(dto.roleId));
    await this.assertBranchesAssignable(scope, branchIds);
    await this.assertReferences(dto);
    await this.assertEmailFree(dto.email);
    // Unknown to anyone: the employee sets a real one from the email link.
    const password = await hash(randomBytes(32).toString('base64url'));
    // Chosen here so the photo can be stored under it before the insert.
    const userId = randomUUID();
    const stored = photo ? await this.uploadPhoto(userId, photo) : null;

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
                joiningDate: toDate(dto.joiningDate),
                salary: dto.salary ?? null,
                photoKey: stored?.photoKey ?? null,
                photoThumbKey: stored?.photoThumbKey ?? null,
                departmentId: dto.departmentId,
                designationId: dto.designationId,
              },
            },
          },
          select: { id: true, email: true, name: true },
        });
        const row = await tx.employee.findUniqueOrThrow({
          where: { userId: created.id },
          include: employeeInclude,
        });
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
      await this.sendInvite(user, label);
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
      assertCanGrant(actor, await this.rolePermissions(dto.roleId));
    }
    let branchIds: string[] | undefined;
    if (dto.branchIds) {
      await this.assertBranchesAssignable(scope, dto.branchIds);
      branchIds = await this.mergeOutOfScopeBranches(scope, id, dto.branchIds);
    }
    await this.assertReferences(dto);
    if (dto.email && dto.email !== current.user.email) {
      await this.assertEmailFree(dto.email);
    }
    const photoChanges = Boolean(photo) || dto.removePhoto === true;
    const stored = photo ? await this.uploadPhoto(id, photo) : null;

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
            joiningDate: dto.joiningDate ? toDate(dto.joiningDate) : undefined,
            salary: dto.salary,
            departmentId: dto.departmentId,
            designationId: dto.designationId,
            ...(photoChanges && {
              photoKey: stored?.photoKey ?? null,
              photoThumbKey: stored?.photoThumbKey ?? null,
            }),
          },
        });
        if (branchIds) {
          await tx.userBranch.deleteMany({
            where: { userId: id, branchId: { notIn: branchIds } },
          });
          await tx.userBranch.createMany({
            data: branchIds.map((branchId) => ({ userId: id, branchId })),
            skipDuplicates: true,
          });
        }

        const after = await tx.employee.findUniqueOrThrow({
          where: { userId: id },
          include: employeeInclude,
        });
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
      await this.deleteStoredPhoto(current);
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
    await this.sendInvite(employee.user, employeeLabel(employee));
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

  private async loadOwn(actor: AuthenticatedUser): Promise<EmployeeRow> {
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
    if (!file && !employee.photoKey) {
      return this.toDto(employee, this.canSeeSalary(actor, employee));
    }
    const stored = file ? await this.uploadPhoto(employee.userId, file) : null;

    const updated = await this.withUploadedPhoto(stored, () =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.employee.update({
          where: { userId: employee.userId },
          data: {
            photoKey: stored?.photoKey ?? null,
            photoThumbKey: stored?.photoThumbKey ?? null,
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

    await this.deleteStoredPhoto(employee);
    return this.toDto(updated, this.canSeeSalary(actor, employee));
  }

  /**
   * Turns the upload into a 512px photo and a 128px thumbnail (square WebP,
   * upright, without metadata such as GPS location) and stores both under
   * new keys. Anything that is not a usable JPEG, PNG or WebP is refused.
   */
  private async uploadPhoto(
    userId: string,
    file: FileToUpload,
  ): Promise<StoredPhoto> {
    let photo: Buffer;
    let thumb: Buffer;
    try {
      [{ buffer: photo }, { buffer: thumb }] = await squareWebp(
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

    const base = `employees/${userId}/photo-${randomUUID()}`;
    const stored = {
      photoKey: `${base}.webp`,
      photoThumbKey: `${base}-thumb.webp`,
    };
    await this.storage.uploadBuffer(photo, stored.photoKey, 'image/webp');
    try {
      await this.storage.uploadBuffer(
        thumb,
        stored.photoThumbKey,
        'image/webp',
      );
    } catch (err) {
      await this.deleteStoredFile(stored.photoKey);
      throw err;
    }
    return stored;
  }

  /** Runs the save; if it fails, the just-uploaded files are deleted again. */
  private async withUploadedPhoto<T>(
    stored: StoredPhoto | null,
    save: () => Promise<T>,
  ): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (stored) await this.deleteStoredPhoto(stored);
      throw err;
    }
  }

  /** Deletes a photo's files (the previous one, after a replace or removal). */
  private async deleteStoredPhoto(photo: {
    photoKey: string | null;
    photoThumbKey: string | null;
  }): Promise<void> {
    for (const key of [photo.photoKey, photo.photoThumbKey]) {
      if (key) await this.deleteStoredFile(key);
    }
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

  private canSeeSalary(actor: AuthenticatedUser, employee: EmployeeRow) {
    return (
      employee.userId === actor.id || hasPermission(actor, 'salaries:read')
    );
  }

  private async toDto(
    row: EmployeeRow,
    showSalary: boolean,
  ): Promise<EmployeeDto> {
    const link = (key: string | null) =>
      key
        ? this.storage.getPresignedUrl(key, PHOTO_URL_TTL_SECONDS)
        : Promise.resolve(null);
    const [photoUrl, thumbUrl] = await Promise.all([
      link(row.photoKey),
      link(row.photoThumbKey),
    ]);
    // Photos uploaded before thumbnails existed fall back to the photo.
    return toEmployeeDto(row, {
      showSalary,
      photoUrl,
      photoThumbUrl: thumbUrl ?? photoUrl,
    });
  }

  /** Loads an employee the request can see; 404 otherwise. */
  private async load(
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
  private async loadManageable(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    state: AccountState = 'active',
  ): Promise<EmployeeRow> {
    const employee = await this.load(scope, id, state);
    assertCanGrant(
      actor,
      employee.user.role?.permissions.map((rp) => rp.permission.name) ?? [],
    );
    return employee;
  }

  private async rolePermissions(roleId: string): Promise<string[]> {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: {
        permissions: { select: { permission: { select: { name: true } } } },
      },
    });
    if (!role) {
      throw new BadRequestException('Role not found.');
    }
    return role.permissions.map((rp) => rp.permission.name);
  }

  private async assertBranchesAssignable(
    scope: BranchScope,
    branchIds: readonly string[],
  ): Promise<void> {
    if (branchIds.some((id) => !scope.canAccess(id))) {
      throw new ForbiddenException(
        'You can only assign branches you have access to.',
      );
    }
    // Otherwise the employee would vanish from the actor's own view.
    if (!scope.hasAllAccess && branchIds.length === 0) {
      throw new BadRequestException('Assign at least one of your branches.');
    }
    const active = await this.prisma.branch.count({
      where: { id: { in: [...branchIds] }, isActive: true },
    });
    if (active !== new Set(branchIds).size) {
      throw new BadRequestException('Every branch must exist and be active.');
    }
  }

  /**
   * The new branch list, plus any current branches outside the actor's own
   * access: a branch manager edits their branches without removing the
   * employee from branches they cannot see.
   */
  private async mergeOutOfScopeBranches(
    scope: BranchScope,
    userId: string,
    requested: readonly string[],
  ): Promise<string[]> {
    if (scope.hasAllAccess) return [...requested];
    const current = await this.prisma.userBranch.findMany({
      where: { userId },
      select: { branchId: true },
    });
    const hidden = current
      .map((b) => b.branchId)
      .filter((branchId) => !scope.canAccess(branchId));
    return [...new Set([...requested, ...hidden])];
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

  private async assertEmailFree(email: string): Promise<void> {
    const existing = await this.users.findByEmail(email);
    if (existing?.deletedAt) {
      throw new ConflictException(
        'This email belongs to a deleted employee. Restore them instead (list them with GET /employees?deleted=true).',
      );
    }
    if (existing) {
      throw new ConflictException('An account with this email already exists.');
    }
  }

  private async sendInvite(
    user: { id: string; email: string; name: string },
    label: string,
  ): Promise<void> {
    const token = await this.passwords.createSetupToken(user.email);
    await this.mail.send(
      user.email,
      renderEmployeeInvite({
        name: user.name,
        setupUrl: `${this.appUrl}/set-password?token=${encodeURIComponent(token)}`,
        expiresInDays: PASSWORD_SETUP_TOKEN_TTL_MS / (24 * 60 * 60_000),
      }),
      { sensitive: true },
    );
    await this.audit.record({
      entityType: AuditEntity.Employee,
      entityId: user.id,
      entityLabel: label,
      action: AuditAction.INVITE_SENT,
    });
  }
}

function requirePermission(
  actor: AuthenticatedUser,
  permission: 'salaries:write',
  action: string,
): void {
  if (!hasPermission(actor, permission)) {
    throw new ForbiddenException(
      `You need the ${permission} permission to ${action}.`,
    );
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

function accountState(state: AccountState): Prisma.EmployeeWhereInput {
  if (state === 'any') return {};
  return {
    user: { deletedAt: state === 'deleted' ? { not: null } : null },
  };
}

/** Employees in branches the user may access (all for all-access users). */
function accessScope(scope: BranchScope): Prisma.EmployeeWhereInput {
  if (scope.hasAllAccess) return {};
  return {
    user: {
      branches: {
        some: { branchId: { in: [...(scope.accessible as string[])] } },
      },
    },
  };
}

/** Lists narrow to the selected branch (X-Branch-Id) when there is one. */
function listScope(scope: BranchScope): Prisma.EmployeeWhereInput {
  if (scope.branchId) {
    return { user: { branches: { some: { branchId: scope.branchId } } } };
  }
  return accessScope(scope);
}

/** Matches name, email, phone, or the employee code (EMP-0042, 42). */
function searchFilter(raw?: string): Prisma.EmployeeWhereInput {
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

/** `YYYY-MM-DD` as midnight UTC, which is how a DATE column stores it. */
function toDate(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}
