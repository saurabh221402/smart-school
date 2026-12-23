import { Controller, Get, HttpCode, Param, Post, Put, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { zApplyTimetable, zAvailability, zBellSchedule, zGenerate, zRequirements, zSlotSet } from '@smartschool/contracts';
import type { z } from 'zod';
import { RequirePermission } from '../../common/auth/access.decorators';
import { CurrentPrincipal } from '../../common/auth/principal.decorator';
import type { Principal } from '../../common/context/request-context';
import { Id } from '../../common/validation/uuid.pipe';
import { ApiZodBody, ZBody } from '../../common/validation/zod';
import { TimetableGenerateService } from './timetable-generate.service';
import { TimetableService } from './timetable.service';

@ApiTags('timetable')
@Controller('timetable')
export class TimetableController {
  constructor(private readonly svc: TimetableService, private readonly gen: TimetableGenerateService) {}

  // ───────── FR-TTB-02 auto-generate ─────────

  @Get('requirements') @RequirePermission('timetable.manage')
  requirements(@CurrentPrincipal() p: Principal) { return this.gen.requirements(p); }

  @Put('requirements/:classId') @RequirePermission('timetable.manage') @ApiZodBody(zRequirements)
  setRequirements(@CurrentPrincipal() p: Principal, @Param('classId', Id) id: string, @ZBody(zRequirements) b: z.infer<typeof zRequirements>) { return this.gen.setRequirements(p, id, b); }

  @Get('availability') @RequirePermission('timetable.manage')
  availability(@CurrentPrincipal() p: Principal) { return this.gen.availability(p); }

  @Put('availability/:membershipId') @RequirePermission('timetable.manage') @ApiZodBody(zAvailability)
  setAvailability(@CurrentPrincipal() p: Principal, @Param('membershipId', Id) id: string, @ZBody(zAvailability) b: z.infer<typeof zAvailability>) { return this.gen.setAvailability(p, id, b); }

  @Post('generate') @RequirePermission('timetable.manage') @HttpCode(200) @ApiZodBody(zGenerate)
  generate(@CurrentPrincipal() p: Principal, @ZBody(zGenerate) b: z.infer<typeof zGenerate>) { return this.gen.generate(p, b); }

  @Post('apply') @RequirePermission('timetable.manage') @HttpCode(200) @ApiZodBody(zApplyTimetable)
  apply(@CurrentPrincipal() p: Principal, @ZBody(zApplyTimetable) b: z.infer<typeof zApplyTimetable>) { return this.gen.apply(p, b); }

  @Get('bell-schedule') @RequirePermission('dashboard.view', 'A')
  schedule(@CurrentPrincipal() p: Principal) { return this.svc.schedule(p); }

  @Put('bell-schedule') @RequirePermission('timetable.manage') @ApiZodBody(zBellSchedule)
  saveSchedule(@CurrentPrincipal() p: Principal, @ZBody(zBellSchedule) b: z.infer<typeof zBellSchedule>) { return this.svc.saveSchedule(p, b); }

  @Get('sections/:sectionId') @RequirePermission('dashboard.view', 'A')
  section(@CurrentPrincipal() p: Principal, @Param('sectionId', Id) id: string) { return this.svc.section(p, id); }

  @Put('sections/:sectionId/slots') @RequirePermission('timetable.manage') @ApiZodBody(zSlotSet)
  setSlot(@CurrentPrincipal() p: Principal, @Param('sectionId', Id) id: string, @ZBody(zSlotSet) b: z.infer<typeof zSlotSet>) { return this.svc.setSlot(p, id, b); }

  @Get('me') @RequirePermission('dashboard.view', 'A')
  mine(@CurrentPrincipal() p: Principal, @Query('date') date?: string) { return this.svc.mine(p, date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : undefined); }

  @Get('students/:studentId') @RequirePermission('students.view')
  student(@CurrentPrincipal() p: Principal, @Param('studentId', Id) id: string) { return this.svc.student(p, id); }
}
