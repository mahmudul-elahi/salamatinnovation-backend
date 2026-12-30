import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { FilePurpose, type Prisma } from '@prisma/client';
import type { ClientInfo } from '../../../common/decorators/client-info.decorator.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { FilesService } from '../../files/files.service.js';
import type { HrSettings } from '../../settings/definitions/hr.settings.js';
import {
  breakWindow,
  distanceMeters,
  ipMatches,
  isRunning,
} from '../attendance-rules.js';
import type {
  PunchDto,
  PunchInDto,
  PunchPlaceDto,
  TodayDto,
} from '../dto/attendance.dto.js';
import {
  AttendanceSupport,
  breakDto,
  breakSeconds,
  breakTimeRef,
  dayInclude,
  type DayRow,
  hoursOf,
  shiftOfDay,
  shiftOptions,
  type Worker,
  work,
} from './attendance-support.js';

type Tx = Prisma.TransactionClient;

interface Place {
  branchId: string | null;
  timeZone: string;
}

/** Punching in and out and taking breaks: any employee, for themselves. */
@Injectable()
export class PunchesService {
  private readonly logger = new Logger(PunchesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AttendanceSupport,
    private readonly files: FilesService,
  ) {}

  async today(actor: AuthenticatedUser, scope: BranchScope): Promise<TodayDto> {
    const worker = await this.support.worker(actor.id);
    const place = await this.place(worker, scope);
    const now = new Date();
    const open = await this.openDay(this.prisma, actor.id, now);
    const { date: punched, options } = await this.support.punchShifts(
      this.prisma,
      worker,
      place.timeZone,
      now,
    );
    const date = open ? toCalendarDate(open.date) : punched;
    const day = open ?? (await this.support.day(this.prisma, actor.id, date));
    const session = open?.sessions.findLast((s) => !s.outAt);
    const last = session ?? day?.sessions.at(-1);
    const current = open?.breaks.find((b) => !b.endedAt);
    const timeZone = open
      ? await this.support.zoneOf(open.branch)
      : place.timeZone;
    return {
      date,
      timeZone,
      punchedIn: Boolean(session),
      inAt: session?.inAt ?? null,
      workFromHome: last?.workFromHome ?? false,
      status: day?.status ?? null,
      behavior: day?.behavior ?? null,
      workedSeconds: day ? work(day, timeZone).workedSeconds : 0,
      breakSeconds: day ? breakSeconds(day) : 0,
      currentBreak: current ? breakDto(current) : null,
      breaks: day?.breaks.map(breakDto) ?? [],
      breakOptions:
        day?.workShift?.breaks.map((b) => breakTimeRef(b.breakTime)) ?? [],
      workShift: day?.workShift
        ? { id: day.workShift.id, name: day.workShift.name }
        : null,
      workShifts: options.map(({ id, name }) => ({ id, name })),
      geo: geoSettings(await this.support.hr()),
    };
  }

  async punchIn(
    actor: AuthenticatedUser,
    scope: BranchScope,
    client: ClientInfo,
    dto: PunchInDto,
    selfie?: FileToUpload,
  ): Promise<TodayDto> {
    const worker = await this.support.worker(actor.id);
    const place = await this.place(worker, scope);
    const hr = await this.support.hr();
    const workFromHome = dto.workFromHome ?? false;
    assertIpAllowed(hr, client.ipAddress, workFromHome);
    const usual = shiftOptions(worker).find((s) => s.id === dto.workShiftId);

    await this.withSelfie(actor.id, selfie, (selfieFileId) =>
      this.prisma.$transaction(async (tx) => {
        await this.support.lock(tx, actor.id);
        // After the lock: a punch that waited is later than the one before.
        const now = new Date();
        const { date, options } = await this.support.punchShifts(
          tx,
          worker,
          place.timeZone,
          now,
          usual,
        );
        // Their own choice does not count on a day they swapped.
        const chosen = options.find((s) => s.id === dto.workShiftId);
        if (dto.workShiftId && !chosen && !usual) {
          throw new BadRequestException(
            'workShiftId is not one of your shifts.',
          );
        }
        const shift = chosen ?? (options.length === 1 ? options[0]! : null);
        const before = await this.support.day(tx, actor.id, date);
        if (await this.openDay(tx, actor.id, now)) {
          throw new ConflictException('You are already punched in.');
        }
        if (!before && !shift) {
          throw new BadRequestException(
            options.length > 1
              ? 'Choose the shift you are working (workShiftId).'
              : 'You have no work shift yet. Ask your manager to set one.',
          );
        }
        const { id: dayId } =
          before ??
          (await this.support.openDay(tx, {
            employeeId: actor.id,
            date,
            branchId: place.branchId,
            shift,
            behavior: await this.support.behavior(
              shift,
              date,
              place.timeZone,
              now,
            ),
          }));
        await tx.attendanceSession.create({
          data: {
            dayId,
            inAt: now,
            workFromHome,
            inNote: dto.note ?? null,
            inMeta: punchPlace(hr, place.branchId, client, dto),
            inSelfieFileId: selfieFileId,
          },
        });
        await this.support.record(
          tx,
          before,
          await this.support.day(tx, actor.id, date),
        );
      }),
    );
    return this.today(actor, scope);
  }

  async punchOut(
    actor: AuthenticatedUser,
    scope: BranchScope,
    client: ClientInfo,
    dto: PunchDto,
    selfie?: FileToUpload,
  ): Promise<TodayDto> {
    const worker = await this.support.worker(actor.id);
    const { branchId } = await this.place(worker, scope);
    const hr = await this.support.hr();

    await this.withSelfie(actor.id, selfie, (selfieFileId) =>
      this.prisma.$transaction(async (tx) => {
        await this.support.lock(tx, actor.id);
        const now = new Date();
        const before = await this.requireOpen(tx, actor.id, now);
        const session = before.sessions.findLast((s) => !s.outAt)!;
        assertIpAllowed(hr, client.ipAddress, session.workFromHome);
        await tx.attendanceBreak.updateMany({
          where: { dayId: before.id, endedAt: null },
          data: { endedAt: now },
        });
        await tx.attendanceSession.update({
          where: { id: session.id },
          data: {
            outAt: now,
            outNote: dto.note ?? null,
            outMeta: punchPlace(hr, branchId, client, dto),
            outSelfieFileId: selfieFileId,
          },
        });
        await this.recordAfter(tx, before);
      }),
    );
    return this.today(actor, scope);
  }

  /** Also used by managers for someone on the floor. */
  async startBreak(employeeId: string, breakTimeId: string): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const now = new Date();
      const before = await this.requireOpen(tx, employeeId, now);
      if (before.breaks.some((b) => !b.endedAt)) {
        throw new ConflictException('Already on a break.');
      }
      const option = before.workShift?.breaks.find(
        (b) => b.breakTimeId === breakTimeId,
      );
      if (!option) {
        throw new BadRequestException(
          "breakTimeId is not one of the shift's breaks.",
        );
      }
      const { name, startTime, endTime } = breakTimeRef(option.breakTime);
      if (startTime && endTime) {
        const { from, to } = breakWindow(
          hoursOf(shiftOfDay(before)),
          toCalendarDate(before.date),
          await this.support.zoneOf(before.branch),
          { startTime, endTime },
        );
        if (now < from || now >= to) {
          throw new ConflictException(
            `${name} is from ${startTime} to ${endTime}.`,
          );
        }
        if (before.breaks.some((b) => b.breakTime?.id === breakTimeId)) {
          throw new ConflictException(`${name} was taken already.`);
        }
      }
      const { id } = await tx.attendanceBreak.create({
        data: { dayId: before.id, breakTimeId, startedAt: now },
      });
      await this.recordAfter(tx, before);
      return id;
    });
  }

  async endBreak(employeeId: string, id?: string): Promise<string> {
    return this.prisma.$transaction(async (tx) => {
      await this.support.lock(tx, employeeId);
      const open = await tx.attendanceBreak.findFirst({
        where: { id, endedAt: null, day: { employeeId } },
        orderBy: { startedAt: 'desc' },
        include: { day: { include: dayInclude } },
      });
      if (!open) throw new ConflictException('Not on a break.');
      await tx.attendanceBreak.update({
        where: { id: open.id },
        data: { endedAt: new Date() },
      });
      await this.recordAfter(tx, open.day);
      return open.id;
    });
  }

  private async recordAfter(tx: Tx, before: DayRow): Promise<void> {
    await this.support.record(
      tx,
      before,
      await this.support.day(
        tx,
        before.employeeId,
        toCalendarDate(before.date),
      ),
    );
  }

  /** The day they are punched in on, unless they forgot to punch out. */
  private async openDay(
    db: Tx | PrismaService,
    employeeId: string,
    now: Date,
  ): Promise<DayRow | null> {
    const days = await db.attendanceDay.findMany({
      where: {
        employeeId,
        date: { gte: new Date(now.getTime() - 3 * 86_400_000) },
        sessions: { some: { outAt: null } },
      },
      orderBy: { date: 'desc' },
      include: dayInclude,
    });
    for (const day of days) {
      const running = isRunning(
        hoursOf(shiftOfDay(day)),
        toCalendarDate(day.date),
        await this.support.zoneOf(day.branch),
        day.sessions.findLast((s) => !s.outAt)!.inAt,
        now,
      );
      if (running) return day;
    }
    return null;
  }

  private async requireOpen(
    tx: Tx,
    employeeId: string,
    now: Date,
  ): Promise<DayRow> {
    const day = await this.openDay(tx, employeeId, now);
    if (!day) throw new ConflictException('Not punched in.');
    return day;
  }

  /** The selected branch, else their first one. */
  private async place(worker: Worker, scope: BranchScope): Promise<Place> {
    const branch = scope.branchId
      ? await this.prisma.branch.findUnique({
          where: { id: scope.branchId },
          select: { id: true, timezone: true },
        })
      : (worker.user.branches[0]?.branch ?? null);
    return {
      branchId: branch?.id ?? null,
      timeZone: await this.support.zoneOf(branch),
    };
  }

  /** Stores the selfie for `save`, and drops it again if that fails. */
  private async withSelfie(
    userId: string,
    selfie: FileToUpload | undefined,
    save: (fileId: string | null) => Promise<void>,
  ): Promise<void> {
    if (!selfie) return save(null);
    const { id } = await this.files.store({
      buffer: selfie.buffer,
      originalName: selfie.originalname,
      latin1Name: true,
      purpose: FilePurpose.ATTENDANCE_SELFIE,
      uploadedById: userId,
    });
    try {
      await save(id);
    } catch (err) {
      await this.files.remove([id]).catch((error: Error) => {
        this.logger.warn(
          `[ATTENDANCE] Could not delete selfie ${id}: ${error.message}`,
        );
      });
      throw err;
    }
  }
}

export function geoSettings(hr: HrSettings): TodayDto['geo'] {
  const keys = {
    none: null,
    google: hr.googleMapsApiKey,
    mapbox: hr.mapboxApiKey,
    ip: hr.ipGeolocationApiKey,
  };
  return {
    provider: hr.geolocationProvider,
    apiKey: keys[hr.geolocationProvider],
  };
}

function assertIpAllowed(
  hr: HrSettings,
  ip: string | null,
  workFromHome: boolean,
): void {
  const refused =
    (hr.ipRule === 'ALLOW' &&
      !workFromHome &&
      !ipMatches(ip ?? '', hr.allowedIps)) ||
    (hr.ipRule === 'RESTRICT' && ipMatches(ip ?? '', hr.restrictedIps));
  if (refused) {
    throw new ForbiddenException(
      `You cannot punch from this network (${ip ?? 'unknown address'}).`,
    );
  }
}

function punchPlace(
  hr: HrSettings,
  branchId: string | null,
  client: ClientInfo,
  dto: PunchDto,
): Prisma.InputJsonObject {
  const { latitude = null, longitude = null } = dto;
  const fence = hr.geofences.find((f) => f.branchId === branchId);
  return {
    ip: client.ipAddress,
    userAgent: client.userAgent,
    latitude,
    longitude,
    address: dto.address ?? null,
    locationError: dto.locationError ?? null,
    inFence: fence
      ? latitude !== null &&
        longitude !== null &&
        distanceMeters(fence, { latitude, longitude }) <= fence.radiusMeters
      : null,
  } satisfies PunchPlaceDto;
}
