import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { DepartmentsController } from './controllers/departments.controller.js';
import { DesignationsController } from './controllers/designations.controller.js';
import { EmployeeStatusesController } from './controllers/employee-statuses.controller.js';
import { WorkShiftsController } from './controllers/work-shifts.controller.js';
import { BreakTimesController } from './controllers/break-times.controller.js';
import { BreakTimesService } from './services/break-times.service.js';
import { EmployeeStatusesService } from './services/employee-statuses.service.js';
import { WorkShiftsService } from './services/work-shifts.service.js';
import { EmployeesController } from './controllers/employees.controller.js';
import { DepartmentsService } from './services/departments.service.js';
import { DesignationsService } from './services/designations.service.js';
import { EmployeesService } from './services/employees.service.js';
import { EmployeeDetailsController } from './controllers/employee-details.controller.js';
import { UserEmployeeController } from './controllers/user-employee.controller.js';
import { EmployeeDetailsService } from './services/employee-details.service.js';
import { DaysOffService } from './services/days-off.service.js';
import { JobHistoryService } from './services/job-history.service.js';
import { EmployeesListDocument } from './employees-list.document.js';

/**
 * Staff management: employees (sign-in account + HR profile), their
 * personal details, addresses, emergency contacts, documents and job
 * history, and the lists they pick from: departments, designations,
 * employee statuses, work shifts.
 */
@Module({
  imports: [UsersModule, AuthModule, AccountsModule],
  controllers: [
    EmployeesController,
    EmployeeDetailsController,
    UserEmployeeController,
    DepartmentsController,
    DesignationsController,
    EmployeeStatusesController,
    WorkShiftsController,
    BreakTimesController,
  ],
  providers: [
    EmployeesService,
    EmployeeDetailsService,
    JobHistoryService,
    DaysOffService,
    DepartmentsService,
    DesignationsService,
    EmployeeStatusesService,
    WorkShiftsService,
    BreakTimesService,
    EmployeesListDocument,
  ],
  exports: [EmployeesService, DaysOffService],
})
export class EmployeesModule {}
