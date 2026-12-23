import { Module } from '@nestjs/common';
import { LeaveController, StaffAttendanceController, SubstitutionsController } from './staff-ops.controller';
import { StaffOpsService } from './staff-ops.service';

@Module({ controllers: [StaffAttendanceController, LeaveController, SubstitutionsController], providers: [StaffOpsService] })
export class StaffOpsModule {}
