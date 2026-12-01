import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { DepartmentsController } from './controllers/departments.controller.js';
import { DesignationsController } from './controllers/designations.controller.js';
import { EmployeeStatusesController } from './controllers/employee-statuses.controller.js';
import { WorkShiftsController } from './controllers/work-shifts.controller.js';
import { EmployeeStatusesService } from './services/employee-statuses.service.js';
import { WorkShiftsService } from './services/work-shifts.service.js';
import { EmployeesController } from './controllers/employees.controller.js';
import { DepartmentsService } from './services/departments.service.js';
import { DesignationsService } from './services/designations.service.js';
import { EmployeesService } from './services/employees.service.js';

/**
 * Staff management: employees (sign-in account + HR profile) and the lists
 * they pick from: departments, designations, employee statuses, work shifts.
 */
@Module({
  imports: [UsersModule, AuthModule],
  controllers: [
    EmployeesController,
    DepartmentsController,
    DesignationsController,
    EmployeeStatusesController,
    WorkShiftsController,
  ],
  providers: [
    EmployeesService,
    DepartmentsService,
    DesignationsService,
    EmployeeStatusesService,
    WorkShiftsService,
  ],
})
export class EmployeesModule {}
