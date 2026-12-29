import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  CorrectionDto,
  CorrectionListDto,
  CorrectionQueryDto,
  CreateCorrectionDto,
  OwnCorrectionQueryDto,
  ReviewCorrectionDto,
  UpdateCorrectionDto,
} from '../dto/attendance.dto.js';
import { CorrectionsService } from '../services/corrections.service.js';

const NOT_FOUND = { description: 'Not yours, nor in your branches.' };
const DECIDED = { description: 'Decided already.' };

@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('attendance-corrections')
export class CorrectionsController {
  constructor(private readonly corrections: CorrectionsService) {}

  @Get()
  @RequirePermissions('attendance:read')
  @ApiOperation({ summary: 'Correction requests of employees, newest first' })
  @ApiOkResponse({ type: CorrectionListDto })
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: CorrectionQueryDto,
  ) {
    return this.corrections.list(scope, query);
  }

  @Get('me')
  @ApiOperation({ summary: 'Your own requests (no permission needed)' })
  @ApiOkResponse({ type: CorrectionListDto })
  listOwn(
    @CurrentUser() actor: RequestUser,
    @Query() query: OwnCorrectionQueryDto,
  ) {
    return this.corrections.listOwn(actor, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Ask to fix a day',
    description:
      'For yourself; for others with employeeId and attendance:write. One waiting request per day.',
  })
  @ApiCreatedResponse({ type: CorrectionDto })
  @ApiBadRequestResponse({ description: 'Times missing, or they do not fit.' })
  @ApiConflictResponse({ description: 'One is waiting for this day.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateCorrectionDto,
  ) {
    return this.corrections.create(actor, scope, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One request: your own, or with attendance:read' })
  @ApiOkResponse({ type: CorrectionDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.corrections.findById(actor, scope, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Change a waiting request',
    description: 'Send it whole: fields left out are cleared.',
  })
  @ApiOkResponse({ type: CorrectionDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(DECIDED)
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCorrectionDto,
  ) {
    return this.corrections.update(actor, scope, id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('attendance:read', 'attendance:review')
  @ApiOperation({
    summary: 'Approve or reject',
    description:
      'Approval changes the attendance; taking it back restores it. The employee is notified. Not for your own requests.',
  })
  @ApiOkResponse({ type: CorrectionDto })
  @ApiForbiddenResponse({ description: 'Your own, or beyond your access.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'The times no longer fit the day.' })
  review(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewCorrectionDto,
  ) {
    return this.corrections.review(actor, scope, id, dto);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Withdraw a waiting request',
    description:
      'Your own; those of others with attendance:read and attendance:delete (or attendance:write).',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse(DECIDED)
  async remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.corrections.remove(actor, scope, id);
  }
}
