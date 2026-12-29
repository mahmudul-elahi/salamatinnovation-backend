import { Module } from '@nestjs/common';
import { EmployeesModule } from '../employees/employees.module.js';
import { AttendanceReportDocument } from './attendance-report.document.js';
import {
  AttendanceController,
  EmployeeAttendanceController,
  OwnAttendanceController,
} from './controllers/attendance.controller.js';
import { CorrectionsController } from './controllers/corrections.controller.js';
import { ShiftSwapsController } from './controllers/shift-swaps.controller.js';
import { AttendanceReportService } from './services/attendance-report.service.js';
import { AttendanceSupport } from './services/attendance-support.js';
import { AttendanceService } from './services/attendance.service.js';
import { CorrectionsService } from './services/corrections.service.js';
import { PunchesService } from './services/punches.service.js';
import { ShiftSwapsService } from './services/shift-swaps.service.js';

/** Punches, breaks, corrections and the attendance report (step 22). */
@Module({
  imports: [EmployeesModule],
  controllers: [
    OwnAttendanceController,
    AttendanceController,
    EmployeeAttendanceController,
    CorrectionsController,
    ShiftSwapsController,
  ],
  providers: [
    AttendanceSupport,
    PunchesService,
    AttendanceService,
    CorrectionsService,
    ShiftSwapsService,
    AttendanceReportService,
    AttendanceReportDocument,
  ],
  exports: [AttendanceSupport],
})
export class AttendanceModule {}
