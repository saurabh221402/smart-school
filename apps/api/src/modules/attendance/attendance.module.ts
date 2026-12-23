import { Module } from '@nestjs/common';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { PeriodAttendanceService } from './period-attendance.service';

@Module({ controllers: [AttendanceController], providers: [AttendanceService, PeriodAttendanceService], exports: [AttendanceService] })
export class AttendanceModule {}
