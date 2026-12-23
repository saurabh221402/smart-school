import { Module } from '@nestjs/common';
import { TimetableController } from './timetable.controller';
import { TimetableGenerateService } from './timetable-generate.service';
import { TimetableService } from './timetable.service';

@Module({ controllers: [TimetableController], providers: [TimetableService, TimetableGenerateService], exports: [TimetableService] })
export class TimetableModule {}
