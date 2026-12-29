import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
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
  CreateShiftSwapDto,
  OwnShiftSwapQueryDto,
  ReviewShiftSwapDto,
  ShiftSwapDto,
  ShiftSwapListDto,
  ShiftSwapQueryDto,
} from '../dto/shift-swap.dto.js';
import { ShiftSwapsService } from '../services/shift-swaps.service.js';

const NOT_FOUND = { description: 'Not yours, nor in your branches.' };

@ApiTags('Attendance')
@ApiBearerAuth()
@Controller('shift-swaps')
export class ShiftSwapsController {
  constructor(private readonly swaps: ShiftSwapsService) {}

  @Get()
  @RequirePermissions('attendance:read')
  @ApiOperation({
    summary: 'Shift swaps of employees, newest first',
    description: 'Search matches either employee.',
  })
  @ApiOkResponse({ type: ShiftSwapListDto })
  list(@CurrentBranch() scope: BranchScope, @Query() query: ShiftSwapQueryDto) {
    return this.swaps.list(scope, query);
  }

  @Get('me')
  @ApiOperation({
    summary: 'Swaps you take part in (no permission needed)',
  })
  @ApiOkResponse({ type: ShiftSwapListDto })
  listOwn(
    @CurrentUser() actor: RequestUser,
    @Query() query: OwnShiftSwapQueryDto,
  ) {
    return this.swaps.listOwn(actor, query);
  }

  @Post()
  @ApiOperation({
    summary: 'Ask to swap shifts with someone for a day',
    description:
      'For yourself; for others with attendance:write. The two must share a branch and work different shifts. Each can be in one waiting or approved swap a day.',
  })
  @ApiCreatedResponse({ type: ShiftSwapDto })
  @ApiBadRequestResponse({
    description:
      'The same person or shift twice, no shift, or a shift that is not theirs.',
  })
  @ApiConflictResponse({ description: 'One of them has a swap that day.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateShiftSwapDto,
  ) {
    return this.swaps.create(actor, scope, dto);
  }

  @Get(':id')
  @ApiOperation({ summary: 'One swap: your own, or with attendance:read' })
  @ApiOkResponse({ type: ShiftSwapDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.swaps.findById(actor, scope, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @RequirePermissions('attendance:read', 'attendance:review')
  @ApiOperation({
    summary: 'Approve a waiting swap',
    description:
      'That day each works the shift of the other: punches, late marks, the calendar, the report and payroll follow it, and attendance already there is worked out again. Both are notified. Not for a swap you are in.',
  })
  @ApiOkResponse({ type: ShiftSwapDto })
  @ApiForbiddenResponse({ description: 'Your own, or beyond your access.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Decided already.' })
  approve(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewShiftSwapDto,
  ) {
    return this.swaps.approve(actor, scope, id, dto.comment ?? null);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @RequirePermissions('attendance:read', 'attendance:review')
  @ApiOperation({
    summary: 'Reject a waiting swap, or take an approval back',
    description:
      'Taking an approval back gives both their own shift for that day again.',
  })
  @ApiOkResponse({ type: ShiftSwapDto })
  @ApiForbiddenResponse({ description: 'Your own, or beyond your access.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Rejected already.' })
  reject(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewShiftSwapDto,
  ) {
    return this.swaps.reject(actor, scope, id, dto.comment ?? null);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({
    summary: 'Withdraw a waiting swap',
    description:
      'One you asked for; those of others with attendance:read and attendance:write.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'Decided already.' })
  async remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.swaps.remove(actor, scope, id);
  }
}
