import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import {
  Client,
  type ClientInfo,
} from '../../../common/decorators/client-info.decorator.js';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  AttendanceDto,
  AttendanceListDto,
  AttendanceQueryDto,
  BreakQueryDto,
  CreateAttendanceDto,
  EmployeeBreakDto,
  EmployeeBreakListDto,
  FloorBreakDto,
  MarkDayDto,
  MarkParamsDto,
  PunchDto,
  PunchInDto,
  StartBreakDto,
  TodayDto,
  UpdateAttendanceDto,
} from '../dto/attendance.dto.js';
import {
  AttendanceReportDto,
  AttendanceReportQueryDto,
  AttendanceStatsDto,
  AttendanceSummaryDto,
  CalendarDto,
  MonthQueryDto,
} from '../dto/attendance-report.dto.js';
import { AttendanceReportService } from '../services/attendance-report.service.js';
import { AttendanceService } from '../services/attendance.service.js';
import { PunchesService } from '../services/punches.service.js';

const MAX_SELFIE_BYTES = 5 * 1024 * 1024;

/** One optional `selfie` file, kept in memory. */
const SelfieUpload = () =>
  UseInterceptors(
    FileInterceptor('selfie', {
      limits: { fileSize: MAX_SELFIE_BYTES, files: 1 },
    }),
  );

const selfiePipe = () =>
  new ParseFilePipe({
    fileIsRequired: false,
    validators: [new MaxFileSizeValidator({ maxSize: MAX_SELFIE_BYTES })],
  });

const NO_PROFILE = { description: 'You have no employee profile.' };
const NOT_FOUND = { description: 'Not found in your branches.' };
const MANAGE_NOTE =
  'Not for your own attendance, and only for employees you may manage.';

/** Your own attendance: any employee, no permission needed. */
@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance/me')
export class OwnAttendanceController {
  constructor(
    private readonly punches: PunchesService,
    private readonly reports: AttendanceReportService,
  ) {}

  @Get('today')
  @ApiOperation({
    summary: 'Where you stand today, and what the punch screen needs',
  })
  @ApiOkResponse({ type: TodayDto })
  @ApiNotFoundResponse(NO_PROFILE)
  today(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
  ) {
    return this.punches.today(actor, scope);
  }

  @Post('punch-in')
  @HttpCode(HttpStatus.OK)
  @SelfieUpload()
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiOperation({
    summary: 'Punch in',
    description:
      'As often as needed in a day. The first punch decides the shift and whether you are early, on time or late. Send X-Branch-Id for the branch you are at.',
  })
  @ApiOkResponse({ type: TodayDto })
  @ApiBadRequestResponse({ description: 'No shift, or several to pick from.' })
  @ApiForbiddenResponse({ description: 'Not allowed from this network.' })
  @ApiConflictResponse({ description: 'You are already punched in.' })
  punchIn(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Client() client: ClientInfo,
    @Body() dto: PunchInDto,
    @UploadedFile(selfiePipe()) selfie?: FileToUpload,
  ) {
    return this.punches.punchIn(actor, scope, client, dto, selfie);
  }

  @Post('punch-out')
  @HttpCode(HttpStatus.OK)
  @SelfieUpload()
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiOperation({
    summary: 'Punch out',
    description:
      'Also ends a running break. A session left open on an earlier day can be ended until 6 hours after its shift; later it needs a correction request.',
  })
  @ApiOkResponse({ type: TodayDto })
  @ApiForbiddenResponse({ description: 'Not allowed from this network.' })
  @ApiConflictResponse({ description: 'You are not punched in.' })
  punchOut(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Client() client: ClientInfo,
    @Body() dto: PunchDto,
    @UploadedFile(selfiePipe()) selfie?: FileToUpload,
  ) {
    return this.punches.punchOut(actor, scope, client, dto, selfie);
  }

  @Post('break-start')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Start one of your shift's breaks" })
  @ApiOkResponse({ type: TodayDto })
  @ApiConflictResponse({ description: 'Not punched in, or on a break.' })
  async breakStart(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: StartBreakDto,
  ) {
    await this.punches.startBreak(actor.id, dto.breakTimeId);
    return this.punches.today(actor, scope);
  }

  @Post('break-end')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'End your break' })
  @ApiOkResponse({ type: TodayDto })
  @ApiConflictResponse({ description: 'You are not on a break.' })
  async breakEnd(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
  ) {
    await this.punches.endBreak(actor.id);
    return this.punches.today(actor, scope);
  }

  @Get('calendar')
  @ApiOperation({ summary: 'Your month, day by day' })
  @ApiOkResponse({ type: CalendarDto })
  @ApiNotFoundResponse(NO_PROFILE)
  calendar(@CurrentUser() actor: RequestUser, @Query() query: MonthQueryDto) {
    return this.reports.calendar(actor.id, query.month);
  }

  @Get('stats')
  @ApiOperation({ summary: 'Your month in numbers' })
  @ApiOkResponse({ type: AttendanceStatsDto })
  @ApiNotFoundResponse(NO_PROFILE)
  stats(@CurrentUser() actor: RequestUser, @Query() query: MonthQueryDto) {
    return this.reports.stats(actor.id, query.month);
  }
}

/** Everyone's attendance, for managers. */
@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance')
export class AttendanceController {
  constructor(
    private readonly attendance: AttendanceService,
    private readonly reports: AttendanceReportService,
  ) {}

  @Get()
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'Days worked, with their sessions, newest first',
    description:
      'Employees in your branches, or in the one in X-Branch-Id. Selfie links are valid for 1 hour.',
  })
  @ApiOkResponse({ type: AttendanceListDto })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: AttendanceQueryDto,
  ) {
    return this.attendance.list(scope, query);
  }

  @Get('report')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'A month of every employee: P, L, A or OFF per day',
    description:
      'For a file, POST /documents with kind `attendance.report` (attendance:export).',
  })
  @ApiOkResponse({ type: AttendanceReportDto })
  report(
    @CurrentBranch() scope: BranchScope,
    @Query() query: AttendanceReportQueryDto,
  ) {
    return this.reports.report(scope, query);
  }

  @Get('breaks')
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Breaks taken; active=true: who is on one now' })
  @ApiOkResponse({ type: EmployeeBreakListDto })
  breaks(@CurrentBranch() scope: BranchScope, @Query() query: BreakQueryDto) {
    return this.attendance.breaks(scope, query);
  }

  @Post('breaks')
  @RequirePermissions('attendance:write')
  @ApiOperation({
    summary: 'Start a break for an employee who is punched in',
    description: MANAGE_NOTE,
  })
  @ApiCreatedResponse({ type: EmployeeBreakDto })
  @ApiConflictResponse({ description: 'Not punched in, or on a break.' })
  startBreak(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: FloorBreakDto,
  ) {
    return this.attendance.startBreak(actor, scope, dto);
  }

  @Post('breaks/:id/end')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('attendance:write')
  @ApiOperation({
    summary: "End an employee's break",
    description: MANAGE_NOTE,
  })
  @ApiOkResponse({ type: EmployeeBreakDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'It has ended already.' })
  endBreak(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attendance.endBreak(actor, scope, id);
  }

  @Put('marks/:employeeId/:date')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('attendance:write')
  @ApiOperation({
    summary: 'Say what a day without attendance counts as',
    description: `Over the shift, holidays and leave: absent, a day off or a holiday. For present, add attendance; for leave, a leave request. ${MANAGE_NOTE}`,
  })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'They worked on this day.' })
  async mark(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param() { employeeId, date }: MarkParamsDto,
    @Body() dto: MarkDayDto,
  ): Promise<void> {
    await this.attendance.mark(actor, scope, employeeId, date, dto);
  }

  @Delete('marks/:employeeId/:date')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('attendance:write')
  @ApiOperation({ summary: 'Remove such a mark', description: MANAGE_NOTE })
  @ApiNoContentResponse()
  async unmark(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param() { employeeId, date }: MarkParamsDto,
  ): Promise<void> {
    await this.attendance.mark(actor, scope, employeeId, date, null);
  }

  @Post()
  @RequirePermissions('attendance:write')
  @ApiOperation({
    summary: 'Enter a day by hand',
    description: `Times are HH:mm at the employee's branch. ${MANAGE_NOTE}`,
  })
  @ApiCreatedResponse({ type: AttendanceDto })
  @ApiBadRequestResponse({
    description: 'Overlapping or future sessions, or before joining.',
  })
  @ApiConflictResponse({ description: 'The day has attendance already.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateAttendanceDto,
  ) {
    return this.attendance.create(actor, scope, dto);
  }

  @Get(':id')
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'One day: sessions with place, device and selfies, and breaks',
  })
  @ApiOkResponse({ type: AttendanceDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.attendance.findById(scope, id);
  }

  @Patch(':id')
  @RequirePermissions('attendance:write')
  @ApiOperation({
    summary: 'Change a day',
    description: `REJECTED and CANCELLED days count as absent. ${MANAGE_NOTE}`,
  })
  @ApiOkResponse({ type: AttendanceDto })
  @ApiNotFoundResponse(NOT_FOUND)
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAttendanceDto,
  ) {
    return this.attendance.update(actor, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('attendance:delete')
  @ApiOperation({ summary: 'Delete a day', description: MANAGE_NOTE })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NOT_FOUND)
  async remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.attendance.remove(actor, scope, id);
  }
}

/** The attendance tabs of an employee's page. */
@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('employees/:id')
@RequirePermissions('attendance:read')
@ApiNotFoundResponse(NOT_FOUND)
export class EmployeeAttendanceController {
  constructor(private readonly reports: AttendanceReportService) {}

  @Get('attendance-calendar')
  @ApiOperation({ summary: "An employee's month, day by day" })
  @ApiOkResponse({ type: CalendarDto })
  async calendar(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: MonthQueryDto,
  ) {
    await this.reports.assertVisible(scope, id);
    return this.reports.calendar(id, query.month);
  }

  @Get('attendance-stats')
  @ApiOperation({
    summary: "An employee's month in numbers, with availability",
  })
  @ApiOkResponse({ type: AttendanceStatsDto })
  async stats(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: MonthQueryDto,
  ) {
    await this.reports.assertVisible(scope, id);
    return this.reports.stats(id, query.month);
  }

  @Get('attendance-summary')
  @ApiOperation({ summary: 'Last punches, shift, and time worked today' })
  @ApiOkResponse({ type: AttendanceSummaryDto })
  async summary(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    await this.reports.assertVisible(scope, id);
    return this.reports.summary(id);
  }
}
