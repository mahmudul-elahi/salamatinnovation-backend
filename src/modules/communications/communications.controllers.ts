import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { billPipe, BillUpload } from '../purchases/controllers/bill-upload.js';
import { AnnouncementsService } from './announcements.service.js';
import {
  AnnouncementDto,
  AnnouncementListDto,
  AnnouncementQueryDto,
  CreateAnnouncementDto,
  CreateEventDto,
  CreateHolidayDto,
  EventCheckInCodeDto,
  EventCheckInDto,
  EventDto,
  EventListDto,
  EventQueryDto,
  FromToDto,
  HolidayDto,
  HolidayListDto,
  OwnAnnouncementListDto,
  OwnEventDto,
  OwnEventListDto,
  RemindedDto,
  RsvpDto,
  UpdateAnnouncementDto,
  UpdateEventDto,
  UpdateHolidayDto,
} from './dto/communications.dto.js';
import { EventsService } from './events.service.js';
import { HolidaysService } from './holidays.service.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

const NO_HOLIDAY = { description: 'No such holiday.' };
const NO_EVENT = { description: 'No such event, or it is not for you.' };
const NO_ANNOUNCEMENT = {
  description: 'No such announcement, or it is not for you.',
};

@ApiTags('Holidays')
@ApiBearerAuth()
@Controller('holidays')
export class HolidaysController {
  constructor(private readonly holidays: HolidaysService) {}

  @Get()
  @ApiOperation({ summary: 'List holidays (any signed-in user)' })
  @ApiOkResponse({ type: HolidayListDto })
  list(@Query() query: PaginationDto) {
    return this.holidays.list(query);
  }

  @Get('calendar')
  @ApiOperation({
    summary: 'Holidays in a period, yearly ones on each of their dates',
  })
  @ApiOkResponse({ type: [HolidayDto] })
  calendar(@Query() query: FromToDto) {
    return this.holidays.calendar(query);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one holiday' })
  @ApiOkResponse({ type: HolidayDto })
  @ApiNotFoundResponse(NO_HOLIDAY)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.holidays.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('holidays:write')
  @ApiOperation({ summary: 'Add a holiday' })
  @ApiCreatedResponse({ type: HolidayDto })
  create(@Body() dto: CreateHolidayDto) {
    return this.holidays.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('holidays:write')
  @ApiOperation({ summary: 'Change a holiday' })
  @ApiOkResponse({ type: HolidayDto })
  @ApiNotFoundResponse(NO_HOLIDAY)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateHolidayDto,
  ) {
    return this.holidays.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('holidays:write')
  @ApiOperation({ summary: 'Delete a holiday' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NO_HOLIDAY)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.holidays.remove(id);
  }
}

@ApiTags('Events')
@ApiBearerAuth()
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Get()
  @RequirePermissions('events:read')
  @ApiOperation({ summary: 'All events, drafts and past ones included' })
  @ApiOkResponse({ type: EventListDto })
  list(@Query() query: EventQueryDto) {
    return this.events.list(query);
  }

  @Get('me')
  @ApiOperation({ summary: 'Coming events for you (any employee)' })
  @ApiOkResponse({ type: OwnEventListDto })
  async listOwn(@CurrentUser() user: RequestUser) {
    return { items: await this.events.listOwn(user.id) };
  }

  @Post('check-in')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Check in with the code at the door (any employee it is for)',
    description:
      'From 2 hours before the start until the end. Without an answer yet, or on the waiting list, you get a place when one is free. Scanning twice changes nothing.',
  })
  @ApiOkResponse({ type: OwnEventDto })
  @ApiBadRequestResponse({ description: 'INVALID_CODE.' })
  @ApiNotFoundResponse({ description: 'The event is over, or not for you.' })
  @ApiConflictResponse({ description: 'CHECK_IN_CLOSED or EVENT_FULL.' })
  checkIn(@CurrentUser() user: RequestUser, @Body() dto: EventCheckInDto) {
    return this.events.checkIn(user.id, dto.code);
  }

  @Get(':id/check-in-code')
  @RequirePermissions('events:write')
  @ApiOperation({
    summary: 'The text for the QR code to print and put at the door',
  })
  @ApiOkResponse({ type: EventCheckInCodeDto })
  @ApiNotFoundResponse(NO_EVENT)
  checkInCode(@Param('id', ParseUUIDPipe) id: string) {
    return this.events.checkInCode(id);
  }

  @Get(':id')
  @RequirePermissions('events:read')
  @ApiOperation({ summary: 'Get one event, with who is coming' })
  @ApiOkResponse({ type: EventDto })
  @ApiNotFoundResponse(NO_EVENT)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.events.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('events:write')
  @ApiOperation({
    summary: 'Add an event',
    description:
      'Its audience is notified once, when it is first published (the default).',
  })
  @ApiCreatedResponse({ type: EventDto })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateEventDto) {
    return this.events.create(user.id, dto);
  }

  @Patch(':id')
  @RequirePermissions('events:write')
  @ApiOperation({ summary: 'Change, publish or archive an event' })
  @ApiOkResponse({ type: EventDto })
  @ApiNotFoundResponse(NO_EVENT)
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEventDto,
  ) {
    return this.events.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('events:write')
  @ApiOperation({ summary: 'Delete an event' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NO_EVENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.events.remove(id);
  }

  @Put(':id/rsvp')
  @ApiOperation({
    summary: 'Say you are coming (any employee it is for)',
    description:
      'The body is optional. Send it again to change the meal. With joinWaitingList a full event puts you in line: when a place comes free the first in line gets it and is notified.',
  })
  @ApiBody({ type: RsvpDto, required: false })
  @ApiOkResponse({ type: OwnEventDto })
  @ApiBadRequestResponse({ description: 'Not one of the meals.' })
  @ApiNotFoundResponse(NO_EVENT)
  @ApiConflictResponse({ description: 'EVENT_FULL.' })
  join(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto?: RsvpDto,
  ) {
    return this.events.join(user.id, id, dto ?? {});
  }

  @Delete(':id/rsvp')
  @ApiOperation({ summary: 'Say you are not coming after all' })
  @ApiOkResponse({ type: OwnEventDto })
  @ApiNotFoundResponse(NO_EVENT)
  leave(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.events.leave(user.id, id);
  }
}

@ApiTags('Announcements')
@ApiBearerAuth()
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get()
  @RequirePermissions('announcements:read')
  @ApiOperation({ summary: 'All announcements, with who confirmed them' })
  @ApiOkResponse({ type: AnnouncementListDto })
  list(@Query() query: AnnouncementQueryDto) {
    return this.announcements.list(query);
  }

  @Get('me')
  @ApiOperation({ summary: 'Live announcements for you (any employee)' })
  @ApiOkResponse({ type: OwnAnnouncementListDto })
  async listOwn(@CurrentUser() user: RequestUser) {
    return { items: await this.announcements.listOwn(user.id) };
  }

  @Get(':id')
  @RequirePermissions('announcements:read')
  @ApiOperation({ summary: 'Get one announcement' })
  @ApiOkResponse({ type: AnnouncementDto })
  @ApiNotFoundResponse(NO_ANNOUNCEMENT)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.announcements.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('announcements:write')
  @ApiOperation({
    summary: 'Add an announcement',
    description:
      'Published by default. Its audience is notified once, on publishDate. To attach files first, create it as DRAFT.',
  })
  @ApiCreatedResponse({ type: AnnouncementDto })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateAnnouncementDto) {
    return this.announcements.create(user.id, dto);
  }

  @Patch(':id')
  @RequirePermissions('announcements:write')
  @ApiOperation({ summary: 'Change, publish or archive an announcement' })
  @ApiOkResponse({ type: AnnouncementDto })
  @ApiNotFoundResponse(NO_ANNOUNCEMENT)
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAnnouncementDto,
  ) {
    return this.announcements.update(user.id, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('announcements:write')
  @ApiOperation({ summary: 'Delete an announcement and its files' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NO_ANNOUNCEMENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.announcements.remove(id);
  }

  @Post(':id/remind')
  @HttpCode(200)
  @RequirePermissions('announcements:write')
  @ApiOperation({
    summary: 'Remind those who have not confirmed reading it',
    description:
      'Only while it is live and asks to be confirmed; once an hour at most.',
  })
  @ApiOkResponse({ type: RemindedDto })
  @ApiConflictResponse({
    description:
      'REMINDED_RECENTLY, not live, or it does not ask to be confirmed.',
  })
  remind(@Param('id', ParseUUIDPipe) id: string): Promise<RemindedDto> {
    return this.announcements.remind(id);
  }

  @Post(':id/acknowledge')
  @HttpCode(204)
  @ApiOperation({ summary: 'Confirm you have read it' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NO_ANNOUNCEMENT)
  acknowledge(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.announcements.acknowledge(user.id, id);
  }

  @Post(':id/attachments')
  @IdempotentRoute()
  @RequirePermissions('announcements:write')
  @BillUpload()
  @ApiOperation({ summary: 'Attach an image or PDF (at most 10, 5 MB each)' })
  @ApiCreatedResponse({ type: AnnouncementDto })
  addAttachment(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(billPipe()) file: FileToUpload,
  ) {
    return this.announcements.addAttachment(user.id, id, file);
  }

  @Delete(':id/attachments/:attachmentId')
  @RequirePermissions('announcements:write')
  @ApiOperation({ summary: 'Remove an attachment' })
  @ApiOkResponse({ type: AnnouncementDto })
  removeAttachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.announcements.removeAttachment(id, attachmentId);
  }
}
