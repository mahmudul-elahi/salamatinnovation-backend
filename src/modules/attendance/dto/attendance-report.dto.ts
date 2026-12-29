import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PunchBehavior } from '@prisma/client';
import {
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import type { DayCode } from '../attendance-month.js';
import { AttendanceEmployeeDto } from './attendance.dto.js';

export const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;

export class MonthQueryDto {
  @ApiPropertyOptional({
    example: '2026-12',
    description: 'Default this month',
  })
  @IsOptional()
  @Matches(MONTH, { message: 'month must be YYYY-MM' })
  month?: string;
}

export class AttendanceReportQueryDto extends MonthQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Name, email, phone or employee code' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

const CODE = {
  type: String,
  nullable: true,
  enum: ['P', 'L', 'A', 'OFF', 'H', 'LV'],
  description:
    'P present, L late, A absent, OFF day off, H holiday, LV on leave; null when it does not count (the future, before joining, no shift)',
} as const;

export class MonthDayDto {
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty(CODE) code!: DayCode;
  @ApiProperty({
    enum: PunchBehavior,
    enumName: 'PunchBehavior',
    nullable: true,
  })
  behavior!: PunchBehavior | null;
  @ApiProperty({ type: String, nullable: true }) attendanceId!: string | null;
  @ApiProperty() scheduledMinutes!: number;
  @ApiProperty() workedSeconds!: number;
  @ApiProperty() overtimeSeconds!: number;
  @ApiProperty({ description: 'Paid leave up to today' })
  leaveSeconds!: number;
  @ApiProperty({
    description:
      "Worked at least the shift's halfDayHours but less than its fullDayHours; from the next day on",
  })
  isHalfDay!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Holiday, leave type, or the note of a mark',
  })
  label!: string | null;
}

export class MonthTotalsDto {
  @ApiProperty() present!: number;
  @ApiProperty() early!: number;
  @ApiProperty() regular!: number;
  @ApiProperty() late!: number;
  @ApiProperty({ description: 'Days with isHalfDay' }) halfDays!: number;
  @ApiProperty() absent!: number;
  @ApiProperty() off!: number;
  @ApiProperty() holiday!: number;
  @ApiProperty({ description: 'Whole days, paid or not' }) leave!: number;
  @ApiProperty({ description: 'Of the days worked and missed so far' })
  scheduledSeconds!: number;
  @ApiProperty() workedSeconds!: number;
  @ApiProperty() overtimeSeconds!: number;
  @ApiProperty() leaveSeconds!: number;
}

export class ReportEmployeeDto extends AttendanceEmployeeDto {
  @ApiProperty({ type: [MonthDayDto] }) days!: MonthDayDto[];
  @ApiProperty({ type: MonthTotalsDto }) totals!: MonthTotalsDto;
}

export class ReportDayDto {
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({ example: 'Tue' }) weekday!: string;
  @ApiProperty() present!: number;
}

export class ReportSummaryDto {
  @ApiProperty() employees!: number;
  @ApiProperty() present!: number;
  @ApiProperty() late!: number;
  @ApiProperty() absent!: number;
  @ApiProperty() leave!: number;
}

export class AttendanceReportDto {
  @ApiProperty({ example: '2026-12' }) month!: string;
  @ApiProperty({ type: [ReportDayDto] }) days!: ReportDayDto[];
  @ApiProperty({ type: [ReportEmployeeDto] }) employees!: ReportEmployeeDto[];
  @ApiProperty({ type: ReportSummaryDto }) summary!: ReportSummaryDto;
}

export class CalendarDto {
  @ApiProperty({ example: '2026-12' }) month!: string;
  @ApiProperty({ type: [MonthDayDto] }) days!: MonthDayDto[];
}

export class StatsPercentDto {
  @ApiProperty() early!: number;
  @ApiProperty() regular!: number;
  @ApiProperty() late!: number;
  @ApiProperty() absent!: number;
}

export class AttendanceStatsDto extends MonthTotalsDto {
  @ApiProperty({ example: '2026-12' }) month!: string;
  @ApiProperty({ type: StatsPercentDto }) percent!: StatsPercentDto;
  @ApiProperty({ description: 'Scheduled, not worked, not paid leave' })
  balanceSeconds!: number;
  @ApiProperty({ description: 'Worked of scheduled' })
  availabilityPercent!: number;
  @ApiProperty() thresholdPercent!: number;
  @ApiProperty({ type: String, enum: ['good', 'bad'], nullable: true })
  availability!: 'good' | 'bad' | null;
}

export class AttendanceSummaryDto extends AttendanceEmployeeDto {
  @ApiProperty({ type: String, nullable: true }) workShift!: string | null;
  @ApiProperty({ type: Date, nullable: true }) lastInAt!: Date | null;
  @ApiProperty({ type: Date, nullable: true }) lastOutAt!: Date | null;
  @ApiProperty() todaySeconds!: number;
}
