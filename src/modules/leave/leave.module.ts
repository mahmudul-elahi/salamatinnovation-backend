import { Module } from '@nestjs/common';
import { AttendanceModule } from '../attendance/attendance.module.js';
import { CommunicationsModule } from '../communications/communications.module.js';
import { EmployeesModule } from '../employees/employees.module.js';
import { AllowancesService } from './allowances.service.js';
import { LeaveRequestsService } from './leave-requests.service.js';
import { LeaveTypesService } from './leave-types.service.js';
import {
  EmployeeLeaveController,
  LeaveController,
  LeaveRequestsController,
  LeaveTypesController,
} from './leave.controllers.js';

/** Leave types, allowances and requests (step 23). */
@Module({
  imports: [AttendanceModule, CommunicationsModule, EmployeesModule],
  controllers: [
    LeaveTypesController,
    LeaveController,
    EmployeeLeaveController,
    LeaveRequestsController,
  ],
  providers: [LeaveTypesService, AllowancesService, LeaveRequestsService],
})
export class LeaveModule {}
